/** Node preview launcher; verification is runtime-neutral. */
import {loadLocalNewsView} from './local-news-read.mjs';
export {loadLocalNewsView} from './local-news-read.mjs';
import {startLocalText} from '../../../local-text/server.mjs';
export function startLocalProjectionPreview(env,port=0){
 const pins={...env};
 if(pins.TPW_MODE!=='LOCAL_DRY_RUN'||pins.TPW_RELEASE_GATE!=='CLOSED'||pins.TPW_GITHUB_WRITES!=='DISABLED')throw Error('VIEW_LOCAL_ONLY');
 return startLocalText(port,{loadNews:()=>loadLocalNewsView(pins)});
}
