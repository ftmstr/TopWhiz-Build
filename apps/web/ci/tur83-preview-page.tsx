/** CI only: copied into App Router by existing workflow, not a permanent route. */
import type {Metadata} from "next";
import {notFound} from "next/navigation";
import {Tur83Preview} from "@/components/tur83-preview/preview";
export const metadata:Metadata={title:"TOPWHIZ | Yerel prototip",robots:{index:false,follow:false}};
export function generateStaticParams(){return [{locale:"tr"},{locale:"en"}]}
export const dynamicParams=false;
export default async function Page({params}:{params:Promise<{locale:string}>}){
 const {locale}=await params;if(locale!=="tr"&&locale!=="en")notFound();
 return <Tur83Preview initialLocale={locale}/>;
}
