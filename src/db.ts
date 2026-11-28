import Dexie, { type Table } from 'dexie';
export type Worker = { code:string; name:string; active:boolean };
export type Responsible = { code:string; name:string; active:boolean };
export type Farm = { code:string; name:string; lots:string[]; inactiveLots?:string[] };
export type Service = { labor:string; laborName:string; sap:string; name:string; unit:string };
export type Line = { worker:Worker; farm:string; lot:string; labor:string; sap:string; activity:string; unit:string; quantity:string };
export type Report = { id?:number; number:string; date:string; lines:Line[]; author:string; authorCode:string; demo?:boolean };
class Database extends Dexie {
 responsibles!:Table<Responsible,string>; workers!:Table<Worker,string>; farms!:Table<Farm,string>; services!:Table<Service,string>; reports!:Table<Report,number>; settings!:Table<{key:string;value:any},string>;
 constructor(){super('casur-planillas-v1');this.version(1).stores({workers:'&code,name',farms:'&code',services:'&[labor+sap+unit],labor,sap',reports:'++id,&number,date',settings:'&key'});this.version(2).stores({responsibles:'&code,name'});}
}
export const db=new Database();
export const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Managua',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
export const dateLabel=(d:string)=>{const [y,m,day]=d.split('-');return `${day}-${['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic'][Number(m)-1]}-${y}`};
export async function saveReport(report:Report){return db.transaction('rw',db.reports,db.settings,async()=>{if(report.id){const updated={...report,demo:false};await db.reports.put(updated);return updated;}const last=Number((await db.settings.get('last'))?.value??179936);let n=last+1;while(await db.reports.where('number').equals(`A${n}`).first())n++;const saved={...report,number:`A${n}`};const id=await db.reports.add(saved);await db.settings.put({key:'last',value:n});return {...saved,id};});}
export const norm=(s:string)=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
