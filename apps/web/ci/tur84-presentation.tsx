/** Pure presentation shared by the isolated TUR83 client preview and signed TUR84 static SSR.
 * No data reads, authority, effects, raw HTML, external URLs or client-side fallback. */
type Variant="fixture"|"signed";
export function knownDifference(a:string|null,b:string|null):boolean{return a!==null&&b!==null&&a!==b}
export function comparisonState(a:string|null,b:string|null):"unknown"|"different"|"same"{
 return a===null||b===null?"unknown":knownDifference(a,b)?"different":"same";
}
export function PreviewNewsCard({variant,title,summary,body,tag,read,icon,detailHref,detailLabel,storyPosition}:{variant:Variant;title:string;summary:string;body:string;tag:string;read:string;icon:string;detailHref?:string;detailLabel?:string;storyPosition?:string}){
 const fixture=variant==="fixture";
 return <article className={fixture?"t83-card":undefined} data-tur84-card="news"><div className={fixture?"t83-news-art":"t84-news-art"} aria-hidden="true">{icon}</div>{fixture?<span className="t83-tag">{tag}</span>:<p className="kicker">{tag}</p>}<h3>{title}</h3><p>{summary}</p><details><summary>{read}</summary><p>{body}</p></details>{detailHref&&<a className="card-link" data-story-link={storyPosition} href={detailHref}>{detailLabel}</a>}</article>
}
export function PreviewPhoneIdentity({variant,label,tag}:{variant:Variant;label:string;tag:string}){
 const fixture=variant==="fixture";
 return <div className={fixture?"t83-device":"t84-device"} data-tur84-card="identity"><div className={fixture?"t83-mini":"t84-mini"} aria-hidden="true"/><div>{fixture?<span className="t83-tag">{tag}</span>:<p className="kicker">{tag}</p>}<h3>{label}</h3></div></div>
}
export function PreviewSpecs({variant,rows,unknown}:{variant:Variant;rows:readonly {field:string;label:string;value:string|null}[];unknown:string}){
 return <div className={variant==="fixture"?"t83-spec":"t84-spec"}>{rows.map(r=><div key={r.field} data-tur84-spec={r.field}><span>{r.label}</span><strong data-tur84-unknown={String(r.value===null)}>{r.value??unknown}</strong></div>)}</div>
}
export function PreviewHeroArt({variant}:{variant:Variant}){
 return <div className={variant==="fixture"?"t83-hero-art":"t84-hero-art"} aria-hidden="true"><div className={variant==="fixture"?"t83-phone-art":"t84-phone-art"}/></div>
}
