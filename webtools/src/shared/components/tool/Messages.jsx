import { usePageMessages } from '../../pageMessages.js';

// The page's errors and warnings no longer sit in the settings column: they go to the indicator in
// the machine panel at the top (the browser panel, or the AXIS Tools tab's toolbar), which opens the
// list (shared/components/MessagesPanel.jsx). Pages keep rendering <Messages result={...} />.
// result: { errors: [text], warnings: [text] } or null.
export default function Messages({ result }) {
  usePageMessages(result);
  return null;
}
