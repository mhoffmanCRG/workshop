import ToolPage from '../toolpath/ToolPage.jsx';
import { createLatheView3d } from './view3d.js';
import { drawWhole, drawZoom } from './drawings.js';

/*
 * The whole page of a lathe tool: the toolpath page (shared/toolpath/ToolPage.jsx) with the lathe's
 * 3D preview and drawings, following the machine's X and Z. Takes the same props as ToolPage.
 */
const LATHE_VIEWS = { createView3d: createLatheView3d, draws: [drawWhole, drawZoom] };

export default function LathePage(props) {
  return (
    <ToolPage views={LATHE_VIEWS} axes="XZ"
      topKey="Seen from above as on the lathe, cut along the centre line:"
      sectionCaption="Close-up at the tool, following it as the program plays"
      viewHint="3D preview. Drag to rotate, shift-drag to move, scroll to zoom, double-click to reset."
      {...props} />
  );
}
