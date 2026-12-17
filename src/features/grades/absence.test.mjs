import assert from "node:assert/strict";
import test from "node:test";
import { absenceLabel, seal, unseal, validAbsences, validate } from "./model.ts";

test("결석일이 감점 및 날짜 순서와 일치해야 한다", () => {
  const first = "2026-09-10", last = "2026-12-10";
  assert.equal(absenceLabel({ attendance:50, absenceDates:[] }),"—");
  assert.equal(absenceLabel({ attendance:47 }),"결석일 확인 중");
  assert.equal(absenceLabel({ attendance:44, absenceDates:[first,last] }),"9월 10일, 12월 10일");
  for (const absenceDates of [[first], [last,first], [first,first], [first,"2026-11-31"]])
    assert.equal(validAbsences({ attendance:44, absenceDates }),false);
});

test("본인용 암호화 결과에 결석일을 포함하고 감점과 불일치하면 거부한다", async () => {
  const student = ["demo","demo@example.org","0000000001","가상 학생"];
  const scores = { attendance:47, absenceDates:["2026-12-10"], assignment:20, status:"제출", finalExam:null };
  const packet = await seal(...student,scores);
  assert.deepEqual(await unseal(...student,packet),scores);
  await assert.rejects(unseal(...student.slice(0,3),"다른 학생",packet));
  assert.throws(()=>validate({...scores,attendance:50}));
});
