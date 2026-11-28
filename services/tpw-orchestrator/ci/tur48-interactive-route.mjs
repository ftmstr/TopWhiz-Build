/** Exact transforms of the accepted route template; fail on source drift. */
export function interactiveRoute(source){
 const rep=(a,b)=>{if(source.split(a).length!==2)throw Error("INTERACTIVE_ROUTE_SOURCE_MATCH");source=source.replace(a,b)};
 source='import {parseView,viewKey,type View} from "@/ci/tpw-interactive-view";\n'+source;
 rep("form-action 'none'","form-action 'self'");
 rep('function validateRendered(value:unknown):','function validateRendered(value:unknown,expected:string):');
 rep('["schemaVersion","dto","documents"]','["schemaVersion","dto","documents","view"]');
 rep('schemaVersion:string;dto:unknown;documents:Record<Locale,unknown>','schemaVersion:string;dto:unknown;documents:Record<Locale,unknown>;view:string');
 rep('v.schemaVersion!=="TPW_SIGNED_RENDER_V1"','v.schemaVersion!=="TPW_SIGNED_INTERACTIVE_V1"||v.view!==expected');
 rep("!html.includes('data-renderer=\"react-static-ssr\"')","!html.includes('data-renderer=\"react-static-ssr\"')||!html.includes('data-interactive=\"server-get\"')");
 rep('async function read():','async function read(view:View):');
 rep('let r:Response;','const key=viewKey(view);let r:Response;');
 rep('Accept:"application/json","Cache-Control":"no-store"','Accept:"application/json","Cache-Control":"no-store","X-TPW-CI-View":key');
 rep('validateRendered(JSON.parse(s))','validateRendered(JSON.parse(s),key)');
 rep('const {locale}=await params;if(new URL(request.url).search)return response(400);','const {locale}=await params;const raw=new URL(request.url).search.slice(1);');
 rep('if(locale==="css")return response(200,professionalCss,"text/css; charset=utf-8");','if(locale==="css")return raw?response(400):response(200,professionalCss+interactiveCss,"text/css; charset=utf-8");');
 rep('try{return response(200,(await read()).documents[locale])}','let view:View;try{view=parseView(raw)}catch{return response(400)}\n try{const result=await read(view);if(view.left&&(!result.dto.phones.some(p=>p.variantId===view.left)||!result.dto.phones.some(p=>p.variantId===view.right)))return response(400);return response(200,result.documents[locale])}');
 rep('const response=(status:number', 'const interactiveCss=`.get-controls{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;background:var(--panel);border:1px solid var(--line);padding:16px;border-radius:12px}.get-controls label{font-weight:650}.get-controls input:not([type=checkbox]),.get-controls select,.get-controls button{min-width:0;width:100%;min-height:44px;font:inherit;border:1px solid var(--line);border-radius:8px;padding:8px;background:var(--bg);color:var(--ink)}.get-controls button{background:#1858b4;color:white;cursor:pointer}.get-controls :focus-visible{outline:3px solid var(--blue)}.get-controls .diff-control{grid-column:1/-1;min-height:44px;display:flex;align-items:center;gap:8px}.get-controls>a{align-self:center;text-decoration:underline}@media(max-width:640px){.get-controls{grid-template-columns:1fr}}`;\nconst response=(status:number');
 return source;
}
