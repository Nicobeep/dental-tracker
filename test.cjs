const assert = require("node:assert/strict");
const vm = require("node:vm");
const {buildView, sanitizeData, addMonths} = vm.runInNewContext(
  require("fs").readFileSync(__dirname + "/model.js","utf8") +
  "\n({buildView,sanitizeData,addMonths})"
);
const db = {
  patients:[{id:1,patientId:"Example"}],
  treatments:["Completed","Referred","Planned"].map((status,i)=>({id:i+1,patientId:1,status,priority:"High"})),
  recalls:[-1,0,7,8,14,15,30,31,0,0].map((days,i)=>({
    id:i+1, patientId:1, nextDue:addMonths("2026-01-01",0),
    status:["Scheduled","Completed"][i-8]||"Pending",
    lastVisit:new Date(Date.UTC(2026,0,1+days)).toISOString().slice(0,10),intervalMonths:0
  }))
};
db.recalls.forEach(r=>r.nextDue=r.lastVisit);
const clean = sanitizeData(db);
const q = buildView(clean,"2026-01-01").queues;
assert.deepEqual(Object.values(q).map(rows=>rows.length),[5,1,2,4,1,8]);
assert.equal(buildView(clean,"2026-01-02").queues.overdue.length,2);
assert.equal(addMonths("2024-01-31",1),"2024-02-29");
assert.throws(()=>sanitizeData({...db,recalls:[...db.recalls,db.recalls[0]]}));
assert.throws(()=>sanitizeData({...db,patients:[]}));
assert.throws(()=>sanitizeData({patients:[]}));
console.log("Model tests passed");
