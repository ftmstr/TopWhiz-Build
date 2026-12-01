/** Node preview launcher; verification is runtime-neutral. */
import {loadLocalDeviceView} from './local-device-read.mjs';
export {loadLocalDeviceView} from './local-device-read.mjs';
import {startLocalText} from '../../../local-text/server.mjs';
export function startLocalDevicePreview(env,port=0,nowFn=Date.now){
 const pins={...env};
 if(pins.TPW_MODE!=='LOCAL_DRY_RUN'||pins.TPW_RELEASE_GATE!=='CLOSED'||pins.TPW_GITHUB_WRITES!=='DISABLED')throw Error('DEVICE_VIEW_LOCAL_ONLY');
 return startLocalText(port,{loadPhones:()=>loadLocalDeviceView(pins,nowFn)});
}
