import TURNING from './lib/turning.js';
import ProfilePage from '../../shared/lathe/ProfilePage.jsx';
import { makeParams } from '../../shared/toolpath/params.js';

const params = makeParams(TURNING.DEFAULTS, 'lathe-turning-settings');

export default function App() {
  return <ProfilePage op={TURNING} params={params} side={1} id="lathe-turning" />;
}
