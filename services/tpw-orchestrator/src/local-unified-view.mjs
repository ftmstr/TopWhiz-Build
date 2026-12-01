/** Node preview launcher; verification is runtime-neutral. */
import {loadUnifiedView} from './local-unified-read.mjs';
export {loadUnifiedView} from './local-unified-read.mjs';
import {startLocalText} from '../../../local-text/server.mjs';
const local=env=>env?.TPW_MODE==='LOCAL_DRY_RUN'&&env.TPW_RELEASE_GATE==='CLOSED'&&env.TPW_GITHUB_WRITES==='DISABLED';
export function startUnifiedPreview(env,port=0,nowFn=Date.now){
 if(!local(env))throw Error('UNIFIED_LOCAL_ONLY');
 const pins={...env};
 return startLocalText(port,{loadCombined:()=>loadUnifiedView(pins,nowFn)});
}
