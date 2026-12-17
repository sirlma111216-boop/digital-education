import initSqlJs, { type Database } from "sql.js";
import wasmUrl from "sql.js/dist/sql-wasm-browser.wasm?url";
import { validAbsences } from "./model";

export const statuses = ["제출", "기록 누락", "미제출", "미확인"];
export type Row = {
  owner?: string; dec14?: string; section: string; no: number; id: string; name: string; major: string;
  absent: number; absenceDates?: string[]; excused: number; unknown: number; attendance: number;
  assignment: string; final_exam: string; status: string; note: string;
};
export type Field = "assignment" | "final_exam" | "status";
export type Book = { data: Uint8Array; rows: Row[] };
export const fields: Field[] = ["assignment","final_exam","status"];
export function valid(value: string, max: number) {
  return value === "" || (/^\d+(\.\d{1,6})?$/.test(value) && Number(value) <= max);
}
export function total(r: Row) {
  return r.assignment && r.final_exam && valid(r.assignment,20) && valid(r.final_exam,30)
    ? Number((r.attendance + Number(r.assignment) + Number(r.final_exam)).toFixed(6)) : null;
}

async function open(data: Uint8Array) {
  const SQL = await initSqlJs({ locateFile: () => wasmUrl });
  const db = new SQL.Database(data);
  db.run("PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON;");
  return db;
}
function check(db: Database) {
  if (db.exec("pragma user_version")[0].values[0][0] !== 3 ||
      db.exec("pragma quick_check")[0].values[0][0] !== "ok" ||
      db.exec("pragma foreign_key_check").length ||
      db.exec("SELECT count(*) FROM sections WHERE academic_year=2026 AND semester=2 AND course_name='디지털교육'")[0].values[0][0] !== 3)
    throw Error("format");
}
export async function readBook(data: Uint8Array): Promise<Book> {
  const db = await open(data);
  try {
    check(db);
    const monday = new Map(db.exec("SELECT 학번,출결 FROM 출결상세 WHERE 분반='EDU2114-S00' AND 수업일='2026-12-14'")[0]?.values.map(([k,v])=>[String(k),String(v)])??[]);
    const dates = new Map<string,string[]>();
    for (const [section,id,day] of db.exec(`SELECT 분반,학번,수업일 FROM 출결상세
      WHERE 기록주차=1 AND 출결='결석' ORDER BY 수업일`)[0]?.values??[]) {
      const key=section+"/"+id;
      dates.set(key,[...(dates.get(key)??[]),String(day)]);
    }
    const rows = db.exec(`SELECT 분반,순번,학번,성명,학과,결석,공결,미기재,출결점수,과제점수,기말점수,과제상태,검토내역
      FROM 성적대장 ORDER BY CASE 분반 WHEN 'EDU2114-S00' THEN 0 ELSE 1 END,분반,순번`)[0].values.map(
      ([section,no,id,name,major,absent,excused,unknown,attendance,a,f,status,note]) => {
        const absenceDates=dates.get(section+"/"+id)??[];
        if (typeof attendance !== "number" || absenceDates.length!==Number(absent) || !validAbsences({attendance,absenceDates}) ||
          !valid(String(a??""),20) || !valid(String(f??""),30) || !statuses.includes(String(status))) throw Error("score");
        return { owner:"", dec14:monday.get(String(id))??"—", section:String(section), no:Number(no), id:String(id), name:String(name), major:String(major),
          absent:Number(absent), absenceDates, excused:Number(excused), unknown:Number(unknown), attendance,
          assignment:String(a??""), final_exam:String(f??""), status:String(status), note:String(note??"") };
      });
    const counts = {"EDU2114-S00":24,"EDGE7734-02":30,"EDGE7734-03":11};
    if (rows.length !== 65 || new Set(rows.map(r => r.id)).size !== 65 ||
        Object.entries(counts).some(([s,n]) => rows.filter(r => r.section===s).length !== n)) throw Error("roster");
    return {data,rows};
  } finally { db.close(); }
}
// For existing online gradebooks, import dates only. Keep live scores, status and account approvals.
export function mergeAbsenceDates(current:Row[],source:Row[]) {
  const roster=new Map(source.map(r=>[r.id,r]));
  if (roster.size!==current.length || source.length!==current.length) throw Error("roster");
  return current.map(r=>{
    const match=roster.get(r.id);
    if (!match || match.section!==r.section || match.name!==r.name || match.absent!==r.absent ||
        match.attendance!==r.attendance || !validAbsences(match)) throw Error("attendance");
    return {...r,absenceDates:match.absenceDates};
  });
}
export async function writeBook(book: Book, rows: Row[]) {
  const db = await open(book.data);
  try {
    db.run("BEGIN");
    rows.forEach((r,i) => {
      const original = book.rows[i];
      if (original.id !== r.id || !valid(r.assignment,20) || !valid(r.final_exam,30) || !statuses.includes(r.status))
        throw Error("record");
      for (const field of fields) {
        if (original[field] === r[field]) continue;
        const key = [r.section,r.id];
        if (field === "status") {
          db.run(`INSERT INTO assignment_reviews(section_id,student_id,status,reason,file_count)
            VALUES(?,?,?,'교수자 직접 확인',0) ON CONFLICT(section_id,student_id) DO UPDATE SET
            status=excluded.status, reason=excluded.reason, reviewed_utc=CURRENT_TIMESTAMP`,[...key,r.status]);
        } else {
          db.run(`UPDATE grades SET ${field}=?,modified_utc=CURRENT_TIMESTAMP WHERE section_id=? AND student_id=?`,
            [r[field]===""?null:Number(r[field]),...key]);
        }
        if (db.getRowsModified() !== 1) throw Error("write");
        db.run("INSERT INTO grade_history(section_id,student_id,field,old_value,new_value) VALUES(?,?,?,?,?)",
          [...key,field,original[field]||null,r[field]||null]);
      }
    });
    db.run("COMMIT");
    check(db);
    return await readBook(db.export());
  } finally { db.close(); }
}
