/** CI presentation preferences only. Never authority, DTO, generation or source selection. */
export type View={news:string;phone:string;left:string;right:string;diff:boolean;device?:string;story?:string;article?:string;metadata?:true};
const id=/^[a-f0-9]{64}$/;
const malformedPercent=/%(?![a-fA-F0-9]{2})/;
export function parseView(raw:string):View{
 if(raw.length>1024||malformedPercent.test(raw))throw Error("QUERY_LIMIT");
 const p=new URLSearchParams(raw),seen=new Set<string>();
 for(const [k,v] of p){if(!["news","phone","left","right","diff","device","story","article","metadata"].includes(k)||seen.has(k)||/[\u0000-\u001f\u007f\ufffd]/u.test(v))throw Error("QUERY_FIELD");seen.add(k)}
 const news=(p.get("news")??"").normalize("NFC").trim(),phone=(p.get("phone")??"").normalize("NFC").trim();
 // Framework URL serialization can obscure the original spelling. Reject
 // malformed percent-like text after one decode as well; never decode twice.
 // This deliberately excludes literal malformed percent text from CI search.
 if(malformedPercent.test(p.get("news")??"")||malformedPercent.test(p.get("phone")??"")||malformedPercent.test(news)||malformedPercent.test(phone))throw Error("QUERY_PERCENT");
 const left=p.get("left")??"",right=p.get("right")??"",diff=p.get("diff");
 if(news.length>80||phone.length>80||(left!==""&&!id.test(left))||(right!==""&&!id.test(right))||Boolean(left)!==Boolean(right)||(left!==""&&left===right)||(diff!==null&&diff!=="1"&&diff!=="0"))throw Error("QUERY_VALUE");
 const device=p.get("device");
 if(device!==null&&!id.test(device))throw Error("QUERY_VALUE");
 const story=p.get("story");
 // A generation-scoped list position, never an article ID or authority selector.
 if(story!==null&&(!/^[1-9][0-9]{0,15}-([1-9]|[12][0-9]|30)$/.test(story)||!Number.isSafeInteger(Number(story.split("-")[0]))||device!==null))throw Error("QUERY_VALUE");
 const article=p.get("article");
 if(article!==null&&(!/^news_[a-z0-9][a-z0-9_-]{5,90}$/.test(article)||device!==null||story!==null))throw Error("QUERY_VALUE");
 const metadata=p.get("metadata");if(metadata!==null&&(metadata!=="1"||article===null))throw Error("QUERY_VALUE");
 return {news,phone,left,right,diff:diff==="1",...(metadata==="1"?{metadata:true as const}:{}),...(device===null?{}:{device}),...(story===null?{}:{story}),...(article===null?{}:{article})};
}
export function viewKey(v:View):string{
 const p=new URLSearchParams();p.set("news",v.news);p.set("phone",v.phone);p.set("left",v.left);p.set("right",v.right);p.set("diff",v.diff?"1":"0");if(v.device)p.set("device",v.device);if(v.story)p.set("story",v.story);if(v.article)p.set("article",v.article);if(v.metadata)p.set("metadata","1");return p.toString();
}
export function contains(text:string,needle:string,lang:"tr"|"en"):boolean{return text.normalize("NFC").toLocaleLowerCase(lang).includes(needle.normalize("NFC").toLocaleLowerCase(lang))}
