/** CI presentation preferences only. Never authority, DTO, generation or source selection. */
export type View={news:string;phone:string;left:string;right:string;diff:boolean};
const id=/^[a-f0-9]{64}$/;
export function parseView(raw:string):View{
 if(raw.length>1024||/%(?![a-fA-F0-9]{2})/.test(raw))throw Error("QUERY_LIMIT");
 const p=new URLSearchParams(raw),seen=new Set<string>();
 for(const [k,v] of p){if(!["news","phone","left","right","diff"].includes(k)||seen.has(k)||/[\u0000-\u001f\u007f\ufffd]/u.test(v))throw Error("QUERY_FIELD");seen.add(k)}
 const news=(p.get("news")??"").normalize("NFC").trim(),phone=(p.get("phone")??"").normalize("NFC").trim();
 const left=p.get("left")??"",right=p.get("right")??"",diff=p.get("diff");
 if(news.length>80||phone.length>80||(left!==""&&!id.test(left))||(right!==""&&!id.test(right))||Boolean(left)!==Boolean(right)||(left!==""&&left===right)||(diff!==null&&diff!=="1"&&diff!=="0"))throw Error("QUERY_VALUE");
 return {news,phone,left,right,diff:diff==="1"};
}
export function viewKey(v:View):string{
 const p=new URLSearchParams();p.set("news",v.news);p.set("phone",v.phone);p.set("left",v.left);p.set("right",v.right);p.set("diff",v.diff?"1":"0");return p.toString();
}
export function contains(text:string,needle:string,lang:"tr"|"en"):boolean{return text.normalize("NFC").toLocaleLowerCase(lang).includes(needle.normalize("NFC").toLocaleLowerCase(lang))}
