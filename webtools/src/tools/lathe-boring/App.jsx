import BORING from './lib/boring.js';
import ProfilePage from '../../shared/lathe/ProfilePage.jsx';
import { makeParams } from '../../shared/toolpath/params.js';

const params = makeParams(BORING.DEFAULTS, 'lathe-boring-settings');

export default function App() {
  return <ProfilePage op={BORING} params={params} side={-1} id="lathe-boring" />;
}
