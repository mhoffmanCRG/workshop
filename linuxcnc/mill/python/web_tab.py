#!/usr/bin/env python3
"""Embed a web page in an AXIS tab, with a small bridge to LinuxCNC.

Usage (in the INI [DISPLAY] section):
    EMBED_TAB_NAME    = Tools
    EMBED_TAB_COMMAND = python3 python/web_tab.py {XID} https://example.com

Pages served from the same origin as URL can talk to LinuxCNC:
    window.webkit.messageHandlers.linuxcnc.postMessage(JSON.stringify({id, cmd, ...}))
      cmd "load"   {name, gcode, overwrite}  write to PROGRAM_PREFIX and open it in AXIS
      cmd "run" | "pause" | "resume" | "stop"
      cmd "status"  resend the full status (the page asks once its listener is set up)
      cmd "ui"     {controls, state, stateClass, dro, canSend, canRun, ...}  what the
                   toolbar's machine section shows (no reply); controls lists the buttons
                   the page uses (send, run, pause, stop, messages); they call
                   window.linuxcncToolbar(action, arg) on the page
    In the web app this is all handled by webtools/src/shared/linuxcnc, which every page loads.
    Before any page script runs, window.linuxcncMachine is set to {kind, axes} from the INI
    (see machine_info), so the pages show only the tools that suit this machine.
    The page receives replies via window.linuxcncReply(id, ok, message, extra)
    and machine status about 10 times a second via window.linuxcncStatus(status).
"""
import json
import os
import re
import subprocess
import sys
import threading
from urllib.parse import urlsplit

import gi
gi.require_version("Gtk", "3.0")
gi.require_version("Gdk", "3.0")
gi.require_version("WebKit2", "4.1")
from gi.repository import Gdk, GLib, Gtk, Pango, WebKit2

# Ubuntu's apport excepthook can block for ~15 s per exception; see probe_screen.py.
sys.excepthook = sys.__excepthook__

AXES = "XYZABCUVW"
TASK_STATES = {1: "estop", 2: "estop-reset", 3: "off", 4: "on"}
INTERP_STATES = {1: "idle", 2: "reading", 3: "paused", 4: "waiting"}
TASK_MODES = {1: "manual", 2: "auto", 3: "mdi"}


def origin(url):
    u = urlsplit(url)
    return (u.scheme, u.netloc)


def ini_find(section, key):
    """A value from LinuxCNC's INI file (INI_FILE_NAME), or None. Works without LinuxCNC running."""
    ini_path = os.environ.get("INI_FILE_NAME")
    if not ini_path:
        return None
    try:
        import linuxcnc
        return linuxcnc.ini(ini_path).find(section, key)
    except ImportError:
        pass
    except Exception:
        return None
    import configparser
    cp = configparser.ConfigParser(strict=False, interpolation=None, inline_comment_prefixes=None)
    cp.optionxform = str
    try:
        cp.read(ini_path)
        return cp.get(section, key, fallback=None)
    except Exception:
        return None


def machine_info():
    """What kind of machine this config drives, for the web pages: {"kind": "mill"|"lathe", "axes": "XYZA"}.

    LinuxCNC itself has no such setting. [DISPLAY] WEBTOOLS_MACHINE = mill|lathe says it outright;
    otherwise it is a lathe if AXIS is in lathe mode ([DISPLAY] LATHE or BACK_TOOL_LATHE) or the
    machine has X and Z but no Y, and a mill if not. axes are the [TRAJ] COORDINATES letters.
    """
    coords = ini_find("TRAJ", "COORDINATES") or ""
    axes = "".join(dict.fromkeys(c for c in coords.upper() if c in AXES))
    kind = (ini_find("DISPLAY", "WEBTOOLS_MACHINE") or "").strip().lower()
    if kind not in ("mill", "lathe"):
        lathe_ui = any((ini_find("DISPLAY", k) or "").strip().lower() in ("1", "true", "yes", "on")
                       for k in ("LATHE", "BACK_TOOL_LATHE"))
        kind = "lathe" if lathe_ui or ("X" in axes and "Z" in axes and "Y" not in axes) else "mill"
    return {"kind": kind, "axes": axes}


def program_dir():
    """PROGRAM_PREFIX from the INI, else ~/linuxcnc/nc_files."""
    prefix = ini_find("DISPLAY", "PROGRAM_PREFIX")
    if prefix:
        return os.path.expanduser(prefix)
    return os.path.expanduser("~/linuxcnc/nc_files")


class Bridge:
    """Carries commands from the page to LinuxCNC and status back to the page."""

    def __init__(self, view, url):
        self.view = view
        self.origin = origin(url)
        self.last = None
        self.toolbar = None     # MachineBar, set in main()
        self.progress = None    # RunProgress, set in main()
        try:
            import linuxcnc
            self.lc = linuxcnc
            self.stat = linuxcnc.stat()
            self.cmd = linuxcnc.command()
        except Exception as e:  # LinuxCNC not running: the page still works, minus the bridge
            print("web_tab: no LinuxCNC connection:", e, file=sys.stderr)
            self.lc = None
            return
        ucm = view.get_user_content_manager()
        ucm.connect("script-message-received::linuxcnc", self.on_message)
        ucm.register_script_message_handler("linuxcnc")
        # status is only pushed when it changes, so a freshly (re)loaded page needs a full copy
        view.connect("load-changed", self.on_load)
        GLib.timeout_add(100, self.push_status)

    def on_load(self, _view, event):
        if event == WebKit2.LoadEvent.FINISHED:
            self.last = None

    # ---------------------------------------------------------------- page I/O

    def js(self, script):
        if hasattr(self.view, "evaluate_javascript"):
            self.view.evaluate_javascript(script, -1, None, None, None, None, None)
        else:
            self.view.run_javascript(script, None, None, None)

    def reply(self, rid, ok, message="", extra=None):
        self.js("window.linuxcncReply && window.linuxcncReply(%s, %s, %s, %s)" % (
            json.dumps(rid), json.dumps(bool(ok)), json.dumps(message), json.dumps(extra or {})))

    def trusted(self):
        uri = self.view.get_uri() or ""
        return origin(uri) == self.origin

    # ---------------------------------------------------------------- status

    def status(self):
        s = self.stat
        s.poll()
        pos = {}
        for i, letter in enumerate(AXES):
            if s.axis_mask & (1 << i):
                work = s.actual_position[i] - s.g5x_offset[i] - s.g92_offset[i] - s.tool_offset[i]
                pos[letter] = round(work, 4)
        return {
            "task": TASK_STATES.get(s.task_state, str(s.task_state)),
            "interp": INTERP_STATES.get(s.interp_state, str(s.interp_state)),
            "mode": TASK_MODES.get(s.task_mode, str(s.task_mode)),
            "paused": bool(s.task_paused) or s.interp_state == self.lc.INTERP_PAUSED,
            "homed": all(s.homed[:s.joints]),
            "file": s.file,
            "line": s.motion_line,
            "pos": pos,
            "feedOverride": round(s.feedrate, 3),
            "vel": round(s.current_vel * 60, 1),     # mm/min
            "spindle": round(s.spindle[0]["speed"], 0) if s.spindle else 0,
        }

    def push_status(self):
        try:
            st = self.status()
        except Exception as e:
            st = {"error": str(e)}
        if self.progress:
            self.progress.update(st)
        text = json.dumps(st)
        if text != self.last and self.trusted():
            self.last = text
            self.js("window.linuxcncStatus && window.linuxcncStatus(%s)" % text)
        return True

    # ---------------------------------------------------------------- commands

    def on_message(self, _ucm, result):
        value = result.get_js_value() if hasattr(result, "get_js_value") else result
        rid = None
        try:
            msg = json.loads(value.to_string())
            rid = msg.get("id")
            if not self.trusted():
                return self.reply(rid, False, "Commands are only accepted from the page this tab was opened on.")
            if msg.get("cmd") == "ui":
                if self.toolbar:
                    self.toolbar.update(msg)
                return
            handler = getattr(self, "do_" + str(msg.get("cmd")), None)
            if not handler:
                return self.reply(rid, False, "Unknown command.")
            handler(rid, msg)
        except Exception as e:
            self.reply(rid, False, "Error: %s" % e)

    def busy(self):
        self.stat.poll()
        return self.stat.interp_state != self.lc.INTERP_IDLE

    def do_load(self, rid, msg):
        if self.busy():
            return self.reply(rid, False, "LinuxCNC is running a program. Stop it before sending a new one.")
        name = os.path.basename(str(msg.get("name") or "pulley.ngc")).strip()
        name = re.sub(r"[^\w.\- ]", "_", name) or "pulley.ngc"
        if not re.search(r"\.(ngc|nc|tap|gcode)$", name, re.I):
            name += ".ngc"
        folder = program_dir()
        os.makedirs(folder, exist_ok=True)
        path = os.path.join(folder, name)
        gcode = str(msg.get("gcode") or "")
        if not gcode.strip():
            return self.reply(rid, False, "There is no G-code to send.")
        if os.path.exists(path) and not msg.get("overwrite"):
            with open(path, encoding="utf-8", errors="replace") as f:
                if f.read() != gcode:
                    return self.reply(rid, False, "%s already exists with different contents." % path,
                                      {"exists": True, "path": path})
        with open(path, "w", encoding="utf-8") as f:
            f.write(gcode)

        def open_in_axis():
            try:
                r = subprocess.run(["axis-remote", path], capture_output=True, text=True, timeout=20)
                ok, err = r.returncode == 0, (r.stderr or r.stdout).strip()
            except Exception as e:
                ok, err = False, str(e)
            GLib.idle_add(self.reply, rid, ok,
                          "Loaded %s in AXIS." % path if ok else "Saved %s, but AXIS did not open it: %s" % (path, err),
                          {"path": path})
        threading.Thread(target=open_in_axis, daemon=True).start()

    def do_run(self, rid, msg):
        s = self.stat
        s.poll()
        if s.task_state != self.lc.STATE_ON:
            return self.reply(rid, False, "Machine is not on.")
        if not all(s.homed[:s.joints]):
            return self.reply(rid, False, "Home the machine first.")
        if s.interp_state != self.lc.INTERP_IDLE:
            return self.reply(rid, False, "LinuxCNC is already running a program.")
        want = msg.get("path")
        if want and os.path.realpath(s.file) != os.path.realpath(want):
            return self.reply(rid, False, "AXIS has a different file loaded (%s). Send the program again." % s.file)
        self.cmd.mode(self.lc.MODE_AUTO)
        self.cmd.wait_complete()
        self.cmd.auto(self.lc.AUTO_RUN, 0)
        self.reply(rid, True, "Program started.")

    def do_status(self, rid, msg):
        # the page is listening now: resend status on the next tick even if it hasn't changed
        self.last = None
        self.reply(rid, True)

    def do_pause(self, rid, msg):
        self.cmd.auto(self.lc.AUTO_PAUSE)
        self.reply(rid, True, "Paused.")

    def do_resume(self, rid, msg):
        self.cmd.auto(self.lc.AUTO_RESUME)
        self.reply(rid, True, "Resumed.")

    def do_stop(self, rid, msg):
        self.cmd.abort()
        self.reply(rid, True, "Stopped.")


class RunProgress(Gtk.ProgressBar):
    """Thin line under the toolbar: how far the running program has got (current line of
    total lines in the file AXIS has loaded). Shown while a program runs or is paused,
    whatever loaded it; hidden when LinuxCNC is idle."""

    def __init__(self):
        super().__init__()
        self.get_style_context().add_class("run-progress")
        self.set_no_show_all(True)
        self.file = None          # (path, mtime) the line count belongs to
        self.total = 0

    def count_lines(self, path):
        try:
            key = (path, os.path.getmtime(path))
        except OSError:
            return 0
        if key != self.file:
            try:
                with open(path, "rb") as f:
                    self.total = sum(1 for _ in f)
            except OSError:
                self.total = 0
            self.file = key
        return self.total

    def update(self, st):
        active = not st.get("error") and st.get("interp") not in (None, "idle") and st.get("file")
        if not active:
            self.hide()
            return
        total = self.count_lines(st["file"])
        line = max(0, min(st.get("line") or 0, total))
        frac = line / total if total else 0
        self.set_fraction(frac)
        ctx = self.get_style_context()
        if st.get("paused"):
            ctx.add_class("paused")
        else:
            ctx.remove_class("paused")
        self.set_tooltip_text("%s  line %d of %d  (%.0f%%)%s" % (
            os.path.basename(st["file"]), line, total, frac * 100, "  paused" if st.get("paused") else ""))
        self.show()


class MachineBar(Gtk.Box):
    """The page's LinuxCNC controls, in the toolbar next to Back/Home/Reload.

    The page keeps all the logic (what is enabled, what Send and Cycle start do) and sends
    what to show as a "ui" message; the buttons call back into the page.
    """

    def __init__(self, bridge):
        super().__init__(orientation=Gtk.Orientation.HORIZONTAL, spacing=6)
        self.bridge = bridge
        self.set_no_show_all(True)       # hidden until the page says what to show

        self.state = Gtk.Label()
        self.state.get_style_context().add_class("mc-state")
        self.dro = Gtk.Label()
        self.dro.get_style_context().add_class("dro")

        # Icon-only buttons, the name in the tooltip. Symbolic theme icons, which GTK recolours to the
        # button text (the dark theme in dark_gtk.css); the panel in the page uses matching icons
        # (webtools/src/shared/buttonIcons.jsx).
        def button(text, action, icon, css=None):
            b = Gtk.Button.new_from_icon_name(icon, Gtk.IconSize.BUTTON)
            b.set_tooltip_text(text)
            b.connect("clicked", lambda *_: self.call(action))
            if css:
                b.get_style_context().add_class(css)
            return b
        self.send = button("Send to LinuxCNC", "send", "document-send-symbolic")
        self.run = button("Cycle start", "run", "media-playback-start-symbolic")
        self.pause = button("Pause", "pause", "media-playback-pause-symbolic")
        self.stop = button("Stop", "stop", "media-playback-stop-symbolic", "danger")
        self.paused = False

        # the page's warnings and errors: triangle and count, red for errors; opens the list in the page
        self.msgs = Gtk.Button.new_with_label("")
        self.msgs.set_image(Gtk.Image.new_from_icon_name("dialog-warning-symbolic", Gtk.IconSize.BUTTON))
        self.msgs.set_always_show_image(True)
        self.msgs.connect("clicked", lambda *_: self.call("messages"))
        self.msgs.set_tooltip_text("No warnings")
        self.msgs.set_sensitive(False)
        self.msgs_key = None

        self.info = Gtk.Label(xalign=0)
        self.info.set_ellipsize(Pango.EllipsizeMode.END)
        self.info.get_style_context().add_class("info")

        for w in (self.state, self.dro, self.send, self.run, self.pause, self.stop, self.msgs):
            self.pack_start(w, False, False, 0)
        self.pack_start(self.info, True, True, 0)
        for w in self.get_children():
            w.set_valign(Gtk.Align.CENTER)
            w.show()

    def call(self, action, arg=None):
        self.bridge.js("window.linuxcncToolbar && window.linuxcncToolbar(%s, %s)" % (
            json.dumps(action), json.dumps(arg)))

    def update(self, ui):
        ctx = self.state.get_style_context()
        for c in ("ok", "warn", "bad"):
            ctx.remove_class(c)
        if ui.get("stateClass") in ("ok", "warn", "bad"):
            ctx.add_class(ui["stateClass"])
        self.state.set_text(ui.get("state") or "")
        self.state.set_visible(bool(ui.get("state")))

        # fixed-width fields so the bar doesn't jiggle as the numbers change
        dro = ui.get("dro") or []
        self.dro.set_markup("  ".join(
            "<span foreground='#9aa5b5'>%s</span>%s" % (GLib.markup_escape_text(k),
                                                         GLib.markup_escape_text(v.rjust(5 if k in ("F", "S") else 9)))
            for k, v in dro))
        self.dro.set_visible(bool(dro))

        # only the controls the page uses (the landing page has no G-code to send); all if it doesn't say
        controls = ui.get("controls")
        used = set(controls) if isinstance(controls, list) else {"send", "run", "pause", "stop"}
        for key, w in (("send", self.send), ("run", self.run), ("pause", self.pause),
                       ("stop", self.stop), ("messages", self.msgs)):
            w.set_visible(key in used)

        msgs = ui.get("messages") or {}
        ne, nw = int(msgs.get("errors") or 0), int(msgs.get("warnings") or 0)
        if (ne, nw) != self.msgs_key:
            self.msgs_key = (ne, nw)
            parts = [("%d error%s" % (ne, "" if ne == 1 else "s")) if ne else "",
                     ("%d warning%s" % (nw, "" if nw == 1 else "s")) if nw else ""]
            summary = ", ".join(x for x in parts if x) or "No warnings"
            self.msgs.set_label(str(ne + nw) if ne + nw else "")
            self.msgs.set_image(Gtk.Image.new_from_icon_name(
                "dialog-error-symbolic" if ne else "dialog-warning-symbolic", Gtk.IconSize.BUTTON))
            self.msgs.set_sensitive(ne + nw > 0)
            self.msgs.set_tooltip_text(summary + ("\nClick to show them" if ne + nw else ""))
            ctx = self.msgs.get_style_context()
            for c in ("msg-warn", "msg-bad"):
                ctx.remove_class(c)
            if ne or nw:
                ctx.add_class("msg-bad" if ne else "msg-warn")

        self.send.set_sensitive(bool(ui.get("canSend")))
        self.run.set_sensitive(bool(ui.get("canRun")))
        # the name, and why it is greyed out if it is
        self.run.set_tooltip_text("Cycle start" + ("\n" + ui["runTitle"] if ui.get("runTitle") else ""))
        self.pause.set_sensitive(bool(ui.get("canPause")))
        paused = bool(ui.get("paused"))
        if paused != self.paused:
            self.paused = paused
            self.pause.set_tooltip_text("Resume" if paused else "Pause")
            self.pause.set_image(Gtk.Image.new_from_icon_name(
                "media-playback-start-symbolic" if paused else "media-playback-pause-symbolic", Gtk.IconSize.BUTTON))
        info = ui.get("info") or ""
        self.info.set_text(info)
        self.info.set_tooltip_text(info or None)
        self.show()

    def on_load(self, _view, event):
        # another page (or a reload) has no machine controls until it says so
        if event == WebKit2.LoadEvent.STARTED:
            self.hide()


def main():
    if len(sys.argv) < 3:
        sys.exit("usage: web_tab.py XID URL")
    xid = int(sys.argv[1], 0)
    url = sys.argv[2]

    # Build in a normal window, then let LinuxCNC's xembed helper force the
    # reparent into AXIS's Tk frame (a bare Gtk.Plug stays blank under Tk).
    window = Gtk.Window()

    # Toolbar colours: same dark palette as the page and the rest of AXIS.
    dark_css = os.path.join(os.path.dirname(os.path.abspath(__file__)), "dark_gtk.css")
    if os.path.exists(dark_css):
        provider = Gtk.CssProvider()
        try:
            provider.load_from_path(dark_css)
            Gtk.StyleContext.add_provider_for_screen(
                Gdk.Screen.get_default(), provider, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION)
        except GLib.Error as e:
            print("web_tab: dark_gtk.css not loaded: %s" % e, file=sys.stderr)

    view = WebKit2.WebView()
    # Paint the page area in the page's own background before it loads (no white flash).
    view.set_background_color(Gdk.RGBA(0x12 / 255, 0x16 / 255, 0x1c / 255, 1))
    settings = view.get_settings()
    # The Ironlake iGPU hangs on GL under Xwayland; keep WebKit off the GPU.
    settings.set_hardware_acceleration_policy(WebKit2.HardwareAccelerationPolicy.NEVER)
    # WebGL therefore runs on llvmpipe (CPU). WebKit hides the renderer name from pages, so
    # tell the page directly; it then skips costly extras such as antialiasing.
    # The machine kind and axes, so the pages show only the tools that suit it (machine_info).
    view.get_user_content_manager().add_script(WebKit2.UserScript(
        "window.softwareGL = true; window.linuxcncMachine = %s;" % json.dumps(machine_info()), WebKit2.UserContentInjectedFrames.TOP_FRAME,
        WebKit2.UserScriptInjectionTime.START, None, None))
    view.bridge = Bridge(view, url)

    back = Gtk.Button.new_from_icon_name("go-previous", Gtk.IconSize.BUTTON)
    back.connect("clicked", lambda *_: view.go_back())
    home = Gtk.Button.new_from_icon_name("go-home", Gtk.IconSize.BUTTON)
    home.connect("clicked", lambda *_: view.load_uri(url))
    reload_ = Gtk.Button.new_from_icon_name("view-refresh", Gtk.IconSize.BUTTON)
    reload_.connect("clicked", lambda *_: view.reload())

    bar = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=4)
    for b in (back, home, reload_):
        bar.pack_start(b, False, False, 0)
    if view.bridge.lc:      # LinuxCNC is up: room for the page's machine controls
        machine = MachineBar(view.bridge)
        view.bridge.toolbar = machine
        view.connect("load-changed", machine.on_load)
        bar.pack_start(machine, True, True, 6)

    box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL)
    box.pack_start(bar, False, False, 0)
    if view.bridge.lc:      # run progress, as a thin line along the bottom of the toolbar
        view.bridge.progress = RunProgress()
        box.pack_start(view.bridge.progress, False, False, 0)
    box.pack_start(view, True, True, 0)
    window.add(box)
    box.show_all()

    from gladevcp import xembed
    # Same as gladevcp: GDK exits on X errors (e.g. when AXIS closes the frame).
    Gdk.error_trap_push()
    plug = xembed.reparent(window, xid)
    plug.connect("destroy", Gtk.main_quit)
    plug.show_all()
    view.load_uri(url)
    Gtk.main()


if __name__ == "__main__":
    main()
