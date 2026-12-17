import test from "node:test";
import assert from "node:assert/strict";
import { seal, unseal, validate, display } from "../src/features/grades/model.ts";

const s={attendance:47,assignment:null,finalExam:null,status:"미제출"};
test("미제출, 미응시, 0점, 총점",()=>{
  assert.deepEqual(display(s),["47점 / 50점","미제출","미응시","미산출"]);
  assert.deepEqual(display({...s,status:"제출",assignment:20,finalExam:0}),["47점 / 50점","20점 / 20점","0점 / 30점","67점 / 100점"]);
  for(const invalid of [{attendance:51},{assignment:21},{finalExam:31},{finalExam:-1},{assignment:"20"}])
    assert.throws(()=>validate({...s,...invalid}));
});
test("승인된 UID, 이메일, 학번, 정규화된 이름으로만 열기",async()=>{
  const inputs=["test-only","test@example.org","0000000001","가상 학생"];
  const packet=await seal(...inputs,s);
  assert.deepEqual(await unseal(...inputs.slice(0,3),"가상학생",packet),s);
  for(const [i,value] of ["other","different@example.org","0000000002","다른학생"].entries()){
    const wrong=[...inputs];wrong[i]=value;
    await assert.rejects(unseal(...wrong,packet));
  }
});
