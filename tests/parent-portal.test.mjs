import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const jsPath = path.join(projectRoot, "js", "parent-records.js");
const sqlPath = path.join(
  projectRoot,
  "supabase",
  "parent_portal_data_access.sql",
);
const attendanceFixPath = path.join(
  projectRoot,
  "supabase",
  "parent_portal_attendance_recursion_fix.sql",
);
const contextFixPath = path.join(
  projectRoot,
  "supabase",
  "parent_portal_context_performance_fix.sql",
);

async function loadParentRecordHelpers() {
  const source = await readFile(jsPath, "utf8");
  const context = vm.createContext({
    document: { addEventListener() {} },
    Intl,
    URLSearchParams,
  });
  vm.runInContext(
    `${source}\nglobalThis.helpers = { parentEscape, parseBreakdown, renderFeesAndPayments, buildParentSchoolMap, getParentRecordContext, matchesParentRecordFilters, parentStatusClass, parentRecordState };`,
    context,
  );
  return context.helpers;
}

test("parent announcements show parent, student, and everyone audiences only", async () => {
  const source = await readFile(
    path.join(projectRoot, "js", "parent-announcements.js"),
    "utf8",
  );
  const context = vm.createContext({ document: { addEventListener() {} } });
  vm.runInContext(
    `${source}\nglobalThis.isVisible = isParentAnnouncementVisible;`,
    context,
  );
  assert.equal(context.isVisible({ target_audience: "All" }), true);
  assert.equal(
    context.isVisible({ target_audience: "Students, Teachers" }),
    true,
  );
  assert.equal(context.isVisible({ target_audience: "Parents" }), true);
  assert.equal(
    context.isVisible({ target_audience: "Teachers, Accountants" }),
    false,
  );
});
test("parent link management is staff-authorized and school-scoped server-side", async () => {
  const source = await readFile(
    path.join(
      projectRoot,
      "supabase",
      "functions",
      "manage-parent-links",
      "index.ts",
    ),
    "utf8",
  );
  assert.match(source, /\["admin", "accountant"\]\.includes\(staff\.role\)/);
  assert.match(source, /\.eq\("school_id", staff\.school_id\)/);
  assert.match(source, /status: "revoked"/);
  assert.doesNotMatch(source, /\.delete\(\)/);
});
test("parent announcement policy is additive and only exposes linked-school audiences", async () => {
  const source = await readFile(
    path.join(
      projectRoot,
      "supabase",
      "parent_portal_announcements_policy.sql",
    ),
    "utf8",
  );
  assert.match(
    source,
    /create policy "parent_portal_announcements_linked_students_select"/i,
  );
  assert.match(source, /link\.parent_user_id = \(select auth\.uid\(\)\)/);
  assert.match(source, /link\.school_id = announcements\.school_id/);
  assert.match(source, /link\.status = 'active'/);
  assert.match(source, /'students'.*'parent'.*'parents'/s);
  assert.match(
    source,
    /create policy "parent_portal_announcements_active_student_scope"[\s\S]*?as restrictive/i,
  );
  assert.match(
    source,
    /join public\.student_enrollments as enrollment[\s\S]*?enrollment\.school_id = announcements\.school_id/i,
  );
  assert.match(
    source,
    /enrollment\.enrollment_status[\s\S]*?not in \('graduated', 'transferred'\)/i,
  );
  assert.doesNotMatch(
    source,
    /drop policy if exists .*on public\.(?!announcements)/i,
  );
});
test("finance filters match student search, term, class, academic year, and status", async () => {
  const source = await readFile(
    path.join(projectRoot, "js", "payment.js"),
    "utf8",
  );
  const functionSource = source.match(
    /function matchesFinanceFeeFilters\(row, filters\) \{[\s\S]*?\n\}/,
  )?.[0];
  assert.ok(functionSource, "finance filter matcher exists");
  const context = vm.createContext({});
  vm.runInContext(
    `${functionSource}\nglobalThis.matches = matchesFinanceFeeFilters;`,
    context,
  );
  const row = {
    studentName: "Wilkin Rugs",
    studentCode: "ST-1010",
    termId: "term-a",
    classId: "class-9",
    yearId: "year-26",
    fee: { status: "Partial" },
  };
  const base = {
    search: "wilkin",
    term: "term-a",
    classId: "class-9",
    year: "year-26",
    status: "Partial",
  };
  assert.equal(context.matches(row, base), true);
  assert.equal(context.matches(row, { ...base, search: "ST-1010" }), true);
  assert.equal(context.matches(row, { ...base, term: "term-b" }), false);
  assert.equal(context.matches(row, { ...base, classId: "class-8" }), false);
  assert.equal(context.matches(row, { ...base, year: "year-25" }), false);
  assert.equal(context.matches(row, { ...base, status: "Paid" }), false);
});
test("finance loads only current-school fee rows, not transferred fee history", async () => {
  const source = await readFile(
    path.join(projectRoot, "js", "payment.js"),
    "utf8",
  );
  const loadFunction = source.match(
    /async function loadStudentFees\(\) \{[\s\S]*?\n\}/,
  )?.[0];
  assert.ok(loadFunction, "finance fee loader exists");
  assert.match(loadFunction, /\.eq\("school_id", schoolId\)/);
  assert.doesNotMatch(
    source,
    /get_school_transfer_fee_history|mapTransferredFeeHistoryRecord/,
  );
});
test("finance maps profile name, photo, and student ID through the student relation", async () => {
  const source = await readFile(
    path.join(projectRoot, "js", "payment.js"),
    "utf8",
  );
  const functionSource = source.match(
    /function mapCurrentFinanceFeeRecords\([\s\S]*?\) \{[\s\S]*?\n\}/,
  )?.[0];
  assert.ok(functionSource, "current fee row mapper exists");
  const context = vm.createContext({});
  vm.runInContext(
    `${functionSource}\nglobalThis.map = mapCurrentFinanceFeeRecords;`,
    context,
  );

  const rows = context.map(
    [{ id: "fee-1", student_id: "student-a", status: "Paid" }],
    {
      "student-a": {
        student_id: "ST-102",
        profiles: { full_name: "John Kenneh", photo_url: "/student.jpg" },
      },
    },
    {},
  );

  assert.equal(rows[0].studentName, "John Kenneh");
  assert.equal(rows[0].studentCode, "ST-102");
  assert.equal(rows[0].studentPhoto, "/student.jpg");
});
test("finance uses enrollment snapshots as a fallback for current fee rows", async () => {
  const source = await readFile(
    path.join(projectRoot, "js", "payment.js"),
    "utf8",
  );
  const functionSource = source.match(
    /function mapCurrentFinanceFeeRecords\([\s\S]*?\) \{[\s\S]*?\n\}/,
  )?.[0];
  assert.ok(functionSource, "current fee row mapper exists");
  const context = vm.createContext({});
  vm.runInContext(
    `${functionSource}\nglobalThis.map = mapCurrentFinanceFeeRecords;`,
    context,
  );

  const rows = context.map(
    [{ id: "fee-1", student_id: "transferred-student" }],
    {},
    {
      "transferred-student": {
        student_name_snapshot: "Snapshot Student",
        student_code_snapshot: "ST-200",
        student_photo_snapshot: "/snapshot.jpg",
      },
    },
    {},
  );

  assert.equal(rows[0].studentName, "Snapshot Student");
  assert.equal(rows[0].studentCode, "ST-200");
  assert.equal(rows[0].studentPhoto, "/snapshot.jpg");
});
test("finance details modal resolves transfer identity and photo fallbacks", async () => {
  const source = await readFile(
    path.join(projectRoot, "js", "payment.js"),
    "utf8",
  );
  const functionSource = source.match(
    /function resolveFinanceStudentIdentity\([\s\S]*?\n\}/,
  )?.[0];
  assert.ok(functionSource, "modal identity resolver exists");
  const context = vm.createContext({});
  vm.runInContext(
    `${functionSource}\nglobalThis.resolve = resolveFinanceStudentIdentity;`,
    context,
  );

  assert.deepEqual(
    {
      ...context.resolve(
        null,
        {
          student_name_snapshot: "Snapshot Student",
          student_code_snapshot: "ST-200",
          student_photo_snapshot: "/snapshot.jpg",
        },
        null,
      ),
    },
    { name: "Snapshot Student", code: "ST-200", photo: "/snapshot.jpg" },
  );
  assert.deepEqual(
    {
      ...context.resolve(
        {
          student_id: "ST-300",
          profiles: { full_name: "Current Name", photo_url: "/current.jpg" },
        },
        null,
        {
          studentName: "Old Name",
          studentCode: "OLD-1",
          studentPhoto: "/old.jpg",
        },
      ),
    },
    { name: "Current Name", code: "ST-300", photo: "/current.jpg" },
  );
});

test("finance modal scroll lock remains until every Finance modal closes", async () => {
  const source = await readFile(
    path.join(projectRoot, "js", "payment.js"),
    "utf8",
  );
  const functionSource = source.match(
    /function setFinanceModalVisibility\(modal, isVisible\) \{[\s\S]*?\n\}/,
  )?.[0];
  assert.ok(functionSource, "Finance modal visibility helper exists");

  const modals = {
    addRecordPaymentModal: { style: { display: "none" } },
    viewPaymentModal: { style: { display: "none" } },
  };
  let bodyLocked = false;
  const context = vm.createContext({
    document: { getElementById: (id) => modals[id] },
    lockBodyScroll: () => {
      bodyLocked = true;
    },
    unLockBodyScroll: () => {
      bodyLocked = false;
    },
  });
  vm.runInContext(
    `${functionSource}\nglobalThis.setVisibility = setFinanceModalVisibility;`,
    context,
  );

  context.setVisibility(modals.addRecordPaymentModal, true);
  assert.equal(bodyLocked, true);
  context.setVisibility(modals.viewPaymentModal, true);
  context.setVisibility(modals.addRecordPaymentModal, false);
  assert.equal(bodyLocked, true);
  context.setVisibility(modals.viewPaymentModal, false);
  assert.equal(bodyLocked, false);
});

test("transfer acceptance and backfill preserve receiving-school student identity", async () => {
  const acceptanceSql = await readFile(
    path.join(projectRoot, "supabase", "student_transfer_acceptance.sql"),
    "utf8",
  );
  const backfillSql = await readFile(
    path.join(
      projectRoot,
      "supabase",
      "finance_transfer_student_identity_backfill.sql",
    ),
    "utf8",
  );

  assert.match(
    acceptanceSql,
    /student_name_snapshot, student_code_snapshot, student_photo_snapshot/i,
  );
  assert.match(
    acceptanceSql,
    /v_student_name, pg_catalog\.btrim\(p_target_student_code\)/i,
  );
  assert.match(backfillSql, /add column if not exists student_photo_snapshot/i);
  assert.match(
    backfillSql,
    /target_enrollment\.school_id = transfer_identity\.target_school_id/i,
  );
  assert.match(backfillSql, /student_name_snapshot = coalesce/i);
  assert.match(backfillSql, /student_code_snapshot = coalesce/i);
  assert.match(backfillSql, /student_photo_snapshot = coalesce/i);
});
test("finance transfer fee RPC is revoked from browser roles; student transfer history remains available", async () => {
  const source = await readFile(
    path.join(projectRoot, "supabase", "finance_transferred_fee_history.sql"),
    "utf8",
  );
  assert.match(source, /security definer[\s\S]*?set search_path = ''/i);
  assert.match(
    source,
    /revoke all on function public\.get_school_transfer_fee_history\(\)[\s\S]*?from public, anon, authenticated/i,
  );
  assert.doesNotMatch(
    source,
    /grant execute on function public\.get_school_transfer_fee_history/i,
  );
  const studentHistorySql = await readFile(
    path.join(projectRoot, "supabase", "student_transfer_acceptance.sql"),
    "utf8",
  );
  assert.match(
    studentHistorySql,
    /grant execute on function public\.get_my_transfer_history\(\) to authenticated/i,
  );
});
test("parent record renderers escape database text before inserting HTML", async () => {
  const helpers = await loadParentRecordHelpers();
  assert.equal(
    helpers.parentEscape(`<img src=x onerror="alert(1)">`),
    "&lt;img src=x onerror=&quot;alert(1)&quot;&gt;",
  );

  helpers.parentRecordState.schools = new Map([
    ["school-1", "<script>school</script>"],
  ]);
  const html = helpers.renderFeesAndPayments([
    {
      id: "fee-1",
      school_id: "school-1",
      total_fees: 100,
      total_paid: 25,
      balance: 75,
      status: "Unpaid",
      fee_breakdown: [{ fee_name: "<b>Tuition</b>", amount: 100 }],
      academic_years: { year_label: "2026/2027" },
      classes: { name: "Grade 9" },
      terms: { name: "Term 1" },
    },
  ]);
  assert.ok(html.includes("&lt;script&gt;school&lt;/script&gt;"));
  assert.ok(html.includes("&lt;b&gt;Tuition&lt;/b&gt;"));
  assert.ok(!html.includes("<script>school</script>"));
});

test("parent record school labels use the schools.school_name column", async () => {
  const helpers = await loadParentRecordHelpers();
  const schools = helpers.buildParentSchoolMap([
    { id: "school-1", school_name: "North High School" },
  ]);
  assert.equal(schools.get("school-1"), "North High School");
  assert.equal(schools.has("school-2"), false);
  helpers.parentRecordState.schools = schools;
  const html = helpers.renderFeesAndPayments([
    {
      id: "fee-1",
      school_id: "school-1",
      total_fees: 0,
      total_paid: 0,
      balance: 0,
      fee_breakdown: [],
    },
  ]);
  assert.ok(html.includes("<td>North High School</td>"));
});

test("grade records can be filtered by their assessment period", async () => {
  const helpers = await loadParentRecordHelpers();
  const context = helpers.getParentRecordContext(
    {
      grades: {
        assessment_id: "period-1",
        assessments: { name: "Midterm" },
        subject_id: "subject-1",
        subjects: { name: "Mathematics" },
      },
    },
    "grades",
  );
  assert.equal(context.periodName, "Midterm");
  assert.equal(context.periodId, "period-1");
  assert.equal(context.subjectName, "Mathematics");
  assert.equal(context.subjectId, "subject-1");
  assert.equal(
    helpers.matchesParentRecordFilters(context, { periodId: "period-1" }),
    true,
  );
  assert.equal(
    helpers.matchesParentRecordFilters(context, { periodId: "period-2" }),
    false,
  );
  assert.equal(
    helpers.matchesParentRecordFilters(context, { subjectId: "subject-1" }),
    true,
  );
  assert.equal(
    helpers.matchesParentRecordFilters(context, { subjectId: "subject-2" }),
    false,
  );
});

test("record statuses receive matching color classes", async () => {
  const helpers = await loadParentRecordHelpers();
  assert.equal(helpers.parentStatusClass("Paid"), "status-success");
  assert.equal(helpers.parentStatusClass("Absent"), "status-danger");
  assert.equal(helpers.parentStatusClass("Late"), "status-warning");
  assert.equal(helpers.parentStatusClass("Excused"), "status-info");
  assert.equal(helpers.parentStatusClass("Unknown"), "status-neutral");
});

test("attendance records can be filtered by subject", async () => {
  const helpers = await loadParentRecordHelpers();
  const context = helpers.getParentRecordContext(
    {
      attendance: {
        subject_id: "subject-1",
        subjects: { name: "Mathematics" },
      },
    },
    "attendance",
  );
  assert.equal(context.subjectName, "Mathematics");
  assert.equal(context.subjectId, "subject-1");
  assert.equal(
    helpers.matchesParentRecordFilters(context, { subjectId: "subject-1" }),
    true,
  );
  assert.equal(
    helpers.matchesParentRecordFilters(context, { subjectId: "subject-2" }),
    false,
  );
});

test("inactive record filters stay hidden despite grid label styling", async () => {
  const css = await readFile(
    path.join(projectRoot, "css", "parent-portal.css"),
    "utf8",
  );
  assert.match(
    css,
    /\.parent-record-filters label\[hidden\]\s*\{\s*display:\s*none\s*!important;/,
  );
});

test("attendance recursion fix replaces only parent portal policies", async () => {
  const sql = await readFile(attendanceFixPath, "utf8");
  assert.ok(
    sql.includes("private.parent_portal_can_read_attendance(attendance.id)"),
  );
  const droppedPolicies = [
    ...sql.matchAll(/drop policy if exists "([^"]+)"/gi),
  ].map((match) => match[1]);
  assert.deepEqual(droppedPolicies, [
    "parent_portal_attendance_sessions_linked_select",
    "parent_portal_attendance_sessions_select_scope",
  ]);
  assert.ok(sql.includes("security definer"));
  assert.ok(sql.includes("parent_user_id = (select auth.uid())"));
});
test("parent context policy fix uses private scoped lookups and only replaces owned policies", async () => {
  const sql = await readFile(contextFixPath, "utf8");
  assert.ok(
    sql.includes(
      "private.parent_portal_can_view_context('school', schools.id)",
    ),
  );
  assert.ok(sql.includes("security definer"));
  assert.ok(sql.includes("parent_user_id = (select auth.uid())"));
  const droppedPolicies = [
    ...sql.matchAll(/drop policy if exists "([^"]+)"/gi),
  ].map((match) => match[1]);
  assert.equal(droppedPolicies.length, 8);
  assert.ok(droppedPolicies.every((name) => name.startsWith("parent_portal_")));
});
test("parent data SQL scopes sensitive reads to active child links and blocks parent writes", async () => {
  const sql = await readFile(sqlPath, "utf8");
  for (const policy of [
    "parent_portal_students_select_scope",
    "parent_portal_enrollments_select_scope",
    "parent_portal_fees_select_scope",
    "parent_portal_payments_select_scope",
    "parent_portal_attendance_records_select_scope",
    "parent_portal_grade_records_select_scope",
  ]) {
    assert.ok(
      sql.includes(`"${policy}"`),
      `missing restrictive parent policy ${policy}`,
    );
  }
  assert.ok(
    sql.includes("as restrictive for select"),
    "must narrow existing permissive school policies for parents",
  );
  assert.ok(
    sql.includes("parent_portal_read_only_' || table_name || '_' || op"),
    "must prevent parents from writing school records",
  );
  assert.ok(
    sql.includes("link.status = 'active'"),
    "inactive or revoked links must not authorize reads",
  );
  assert.ok(
    sql.includes("g.category_id = p_id"),
    "assessment category must use the actual grades.category_id column",
  );
  assert.ok(
    !sql.includes("g.assessment_category_id"),
    "do not reference a nonexistent grades column",
  );
  assert.ok(
    sql.includes("private.current_profile_role()"),
    "role checks must avoid recursive profiles RLS queries",
  );
  assert.ok(
    sql.includes("private.parent_portal_can_read_attendance(attendance.id)"),
    "attendance policies must use the recursion-safe helper",
  );
  const attendancePolicySection = sql
    .split("-- Grades:")[0]
    .split("-- Attendance details")[1];
  assert.ok(
    attendancePolicySection.includes(
      "private.parent_portal_can_read_attendance(attendance.id)",
    ),
  );
  const droppedPolicies = [
    ...sql.matchAll(/drop policy if exists "([^"]+)"/gi),
  ].map((match) => match[1]);
  assert.ok(droppedPolicies.length > 0);
  assert.ok(
    droppedPolicies.every((name) => name.startsWith("parent_portal_")),
    "only policies owned by this patch may be replaced",
  );
  assert.ok(
    !/alter table public\.[a-z_]+ enable row level security/i.test(sql),
    "do not toggle existing table RLS configuration",
  );
  assert.ok(
    !sql.includes('"Users can view their own profile row"'),
    "do not replace any existing profile policy",
  );
  assert.ok(
    sql.includes('"parent_portal_profiles_linked_select"'),
    "linked parents need additive profile access across schools",
  );
  assert.match(
    sql,
    /parent_user_id = \(select auth\.uid\(\)\)[\s\S]*student_id = profiles\.id[\s\S]*link\.status = 'active'/,
    "profile reads must stay limited to actively linked students",
  );
});

test("parent dashboard and record header request and display linked student photos", async () => {
  const dashboard = await readFile(
    path.join(projectRoot, "js", "parent-dashboard.js"),
    "utf8",
  );
  const records = await readFile(jsPath, "utf8");
  const dashboardHtml = await readFile(
    path.join(projectRoot, "html", "parent-dashboard.html"),
    "utf8",
  );
  const recordsHtml = await readFile(
    path.join(projectRoot, "html", "parent-records.html"),
    "utf8",
  );
  assert.match(dashboard, /profiles\(full_name, photo_url\)/);
  assert.match(records, /profiles\(full_name, photo_url\)/);
  assert.match(dashboardHtml, /id="selectedStudentPhoto"/);
  assert.match(recordsHtml, /id="recordStudentPhoto"/);
  assert.match(dashboard, /parsedPhotoUrl\.protocol/);
  assert.match(records, /parsedPhotoUrl\.protocol/);
});

test("finance table uses thin cell grid borders and all finance buttons round on mobile", async () => {
  const css = await readFile(
    path.join(projectRoot, "css", "payment.css"),
    "utf8",
  );
  assert.match(
    css,
    /\.finance-page \.payments-table-card tbody tr > td\s*\{\s*border:\s*1px solid rgb\(219,\s*215,\s*215\);/,
  );
  assert.match(
    css,
    /\.finance-page \.payments-table-card th\s*\{\s*border:\s*1px solid rgb\(219,\s*215,\s*215\);/,
  );
  assert.match(
    css,
    /\.finance-page \.payments-table-card table\s*\{\s*border-collapse:\s*collapse;/,
  );
  const mobileStyles = css.slice(
    css.lastIndexOf("@media screen and (max-width: 768px)"),
  );
  assert.match(
    mobileStyles,
    /\.finance-page \.finances-container button\s*\{\s*border-radius:\s*10px;/,
  );
  assert.match(
    mobileStyles,
    /\.finance-page \.recordPayment-modal \.form-group input,[\s\S]*?\.finance-page \.recordPayment-modal \.item-payment-input\s*\{\s*border-radius:\s*10px;/,
  );
});

test("fees & payments view removes All options, defaults to active filters, and queries by selected filters", async () => {
  const source = await readFile(jsPath, "utf8");

  function makeSelect(initialOptions = []) {
    const select = {
      options: [...initialOptions],
      value: "",
      replaceChildren(...items) {
        this.options = [...items];
        this.value = this.options[0]?.value ?? "";
      },
      add(option) {
        this.options.push(option);
        if (this.options.length === 1) this.value = option.value;
      },
    };
    return select;
  }

  class MockOption {
    constructor(text, value) {
      this.text = text;
      this.value = value;
      this.disabled = false;
    }
  }

  const selects = {
    recordSchoolFilter: makeSelect([new MockOption("All schools", "")]),
    recordYearFilter: makeSelect([new MockOption("All years", "")]),
    recordClassFilter: makeSelect([new MockOption("All classes", "")]),
    recordTermFilter: makeSelect([new MockOption("All semesters", "")]),
  };

  const context = vm.createContext({
    document: {
      addEventListener() {},
      getElementById(id) {
        return selects[id] || null;
      },
    },
    Option: MockOption,
    Intl,
    URLSearchParams,
  });

  vm.runInContext(
    `${source}\nglobalThis.feesTestApi = { parentRecordState, buildFeesFilters, loadFilteredFeesData };`,
    context,
  );

  const { parentRecordState, buildFeesFilters, loadFilteredFeesData } =
    context.feesTestApi;

  parentRecordState.view = "fees";
  parentRecordState.feesInitialized = false;
  parentRecordState.student = {
    id: "stu-1",
    school_id: "school-2",
    class_id: "class-2",
  };
  parentRecordState.schools = new Map([
    ["school-1", "Old School"],
    ["school-2", "Active School"],
  ]);
  parentRecordState.feeFilterRows = [
    {
      school_id: "school-1",
      academic_year_id: "year-1",
      class_id: "class-1",
      term_id: "term-1",
      academic_years: { id: "year-1", year_label: "2025-2026", status: "inactive" },
      classes: { id: "class-1", name: "Grade 9", status: "inactive" },
      terms: { id: "term-1", name: "1st Semester", status: "inactive" },
    },
    {
      school_id: "school-2",
      academic_year_id: "year-2",
      class_id: "class-2",
      term_id: "term-2",
      academic_years: { id: "year-2", year_label: "2026-2027", status: "active" },
      classes: { id: "class-2", name: "Grade 10", status: "active" },
      terms: { id: "term-2", name: "1st Semester", status: "inactive" },
    },
    {
      school_id: "school-2",
      academic_year_id: "year-2",
      class_id: "class-2",
      term_id: "term-3",
      academic_years: { id: "year-2", year_label: "2026-2027", status: "active" },
      classes: { id: "class-2", name: "Grade 10", status: "active" },
      terms: { id: "term-3", name: "2nd Semester", status: "active" },
    },
  ];

  buildFeesFilters();

  for (const select of Object.values(selects)) {
    assert.ok(
      select.options.every((opt) => opt.value !== ""),
      "must not include an empty/All option",
    );
  }
  assert.deepEqual(JSON.parse(selects.recordSchoolFilter.value), ["school-2"]);
  assert.deepEqual(JSON.parse(selects.recordYearFilter.value), ["year-2"]);
  assert.deepEqual(JSON.parse(selects.recordClassFilter.value), ["class-2"]);
  assert.deepEqual(JSON.parse(selects.recordTermFilter.value), ["term-3"]);

  const recordedQueries = [];
  const mockClient = {
    from(table) {
      const filters = [];
      const builder = {
        select() {
          return builder;
        },
        eq(col, val) {
          filters.push(["eq", col, val]);
          return builder;
        },
        in(col, vals) {
          filters.push(["in", col, vals]);
          return builder;
        },
        order() {
          return builder;
        },
        then(resolve) {
          recordedQueries.push({ table, filters });
          if (table === "student_fees") {
            return Promise.resolve(
              resolve({ data: [{ id: "fee-99", school_id: "school-2" }], error: null }),
            );
          }
          return Promise.resolve(
            resolve({
              data: [{ id: "pay-1", student_fee_id: "fee-99", amount: 50 }],
              error: null,
            }),
          );
        },
      };
      return builder;
    },
  };

  await loadFilteredFeesData(mockClient, "stu-1");

  assert.equal(recordedQueries.length, 2);
  assert.equal(recordedQueries[0].table, "student_fees");
  assert.deepEqual(recordedQueries[0].filters, [
    ["eq", "student_id", "stu-1"],
    ["eq", "school_id", "school-2"],
    ["eq", "academic_year_id", "year-2"],
    ["eq", "class_id", "class-2"],
    ["eq", "term_id", "term-3"],
  ]);
  assert.equal(recordedQueries[1].table, "payment_transactions");
  assert.deepEqual(recordedQueries[1].filters, [
    ["eq", "student_id", "stu-1"],
    ["in", "student_fee_id", ["fee-99"]],
  ]);
  assert.equal(parentRecordState.fees.length, 1);
  assert.equal(parentRecordState.payments.length, 1);
});

test("attendance view removes All options for school/year/class/semester, keeps All for assessment/subject, defaults to active, and queries by filters", async () => {
  const source = await readFile(jsPath, "utf8");

  function makeSelect(initialOptions = []) {
    return {
      options: [...initialOptions],
      value: "",
      replaceChildren(...items) {
        this.options = [...items];
        this.value = this.options[0]?.value ?? "";
      },
      add(option) {
        this.options.push(option);
        if (this.options.length === 1) this.value = option.value;
      },
    };
  }

  class MockOption {
    constructor(text, value) {
      this.text = text;
      this.value = value;
      this.disabled = false;
    }
  }

  const selects = {
    recordSchoolFilter: makeSelect([new MockOption("All schools", "")]),
    recordYearFilter: makeSelect([new MockOption("All years", "")]),
    recordClassFilter: makeSelect([new MockOption("All classes", "")]),
    recordTermFilter: makeSelect([new MockOption("All semesters", "")]),
    recordPeriodFilter: makeSelect([new MockOption("All assessment", "")]),
    recordSubjectFilter: makeSelect([new MockOption("All subjects", "")]),
  };

  const context = vm.createContext({
    document: {
      addEventListener() {},
      getElementById(id) {
        return selects[id] || null;
      },
    },
    Option: MockOption,
    Intl,
    URLSearchParams,
    getAssessmentPeriodKey(name) {
      return `period:${String(name || "").toLowerCase()}`;
    },
    getAssessmentPeriodLabel(name) {
      return String(name || "");
    },
    getAssessmentPeriodNumber() {
      return 1;
    },
  });

  vm.runInContext(
    `${source}\nglobalThis.attendanceTestApi = { parentRecordState, buildCascadingActiveFilters, loadFilteredAttendanceData };`,
    context,
  );

  const {
    parentRecordState,
    buildCascadingActiveFilters,
    loadFilteredAttendanceData,
  } = context.attendanceTestApi;

  parentRecordState.view = "attendance";
  parentRecordState.attendanceInitialized = false;
  parentRecordState.student = {
    id: "stu-1",
    school_id: "school-2",
    class_id: "class-2",
  };
  parentRecordState.schools = new Map([
    ["school-1", "Old School"],
    ["school-2", "Active School"],
  ]);
  parentRecordState.attendanceFilterRows = [
    {
      attendance: {
        school_id: "school-1",
        academic_year_id: "year-1",
        class_id: "class-1",
        term_id: "term-1",
        subject_id: "sub-1",
        assessment_id: "assess-1",
        academic_years: { id: "year-1", year_label: "2025-2026", status: "inactive" },
        classes: { id: "class-1", name: "Grade 9", status: "inactive" },
        terms: { id: "term-1", name: "1st Semester", status: "inactive" },
        subjects: { id: "sub-1", name: "History" },
        assessments: { id: "assess-1", name: "1st Period" },
      },
    },
    {
      attendance: {
        school_id: "school-2",
        academic_year_id: "year-2",
        class_id: "class-2",
        term_id: "term-3",
        subject_id: "sub-2",
        assessment_id: "assess-2",
        academic_years: { id: "year-2", year_label: "2026-2027", status: "active" },
        classes: { id: "class-2", name: "Grade 10", status: "active" },
        terms: { id: "term-3", name: "2nd Semester", status: "active" },
        subjects: { id: "sub-2", name: "Mathematics" },
        assessments: { id: "assess-2", name: "1st Period" },
      },
    },
  ];

  buildCascadingActiveFilters("attendance");

  for (const id of [
    "recordSchoolFilter",
    "recordYearFilter",
    "recordClassFilter",
    "recordTermFilter",
  ]) {
    assert.ok(
      selects[id].options.every((opt) => opt.value !== ""),
      `${id} must not include an empty/All option`,
    );
  }
  assert.equal(selects.recordPeriodFilter.options[0].value, "");
  assert.equal(selects.recordPeriodFilter.options[0].text, "All assessment");
  assert.equal(selects.recordPeriodFilter.value, "");

  assert.equal(selects.recordSubjectFilter.options[0].value, "");
  assert.equal(selects.recordSubjectFilter.options[0].text, "All subjects");
  assert.equal(selects.recordSubjectFilter.value, "");

  assert.deepEqual(JSON.parse(selects.recordSchoolFilter.value), ["school-2"]);
  assert.deepEqual(JSON.parse(selects.recordYearFilter.value), ["year-2"]);
  assert.deepEqual(JSON.parse(selects.recordClassFilter.value), ["class-2"]);
  assert.deepEqual(JSON.parse(selects.recordTermFilter.value), ["term-3"]);

  const recordedQueries = [];
  const mockClient = {
    from(table) {
      const filters = [];
      const builder = {
        select() {
          return builder;
        },
        eq(col, val) {
          filters.push(["eq", col, val]);
          return builder;
        },
        in(col, vals) {
          filters.push(["in", col, vals]);
          return builder;
        },
        order() {
          return builder;
        },
        then(resolve) {
          recordedQueries.push({ table, filters });
          return Promise.resolve(
            resolve({
              data: [{ id: "att-1", status: "Present" }],
              error: null,
            }),
          );
        },
      };
      return builder;
    },
  };

  await loadFilteredAttendanceData(mockClient, "stu-1");

  assert.equal(recordedQueries.length, 1);
  assert.equal(recordedQueries[0].table, "attendance_records");
  assert.deepEqual(recordedQueries[0].filters, [
    ["eq", "student_id", "stu-1"],
    ["eq", "attendance.school_id", "school-2"],
    ["eq", "attendance.academic_year_id", "year-2"],
    ["eq", "attendance.class_id", "class-2"],
    ["eq", "attendance.term_id", "term-3"],
  ]);
  assert.equal(parentRecordState.attendance.length, 1);
});

test("grades view removes All options for school/year/class/semester, keeps All for assessment/subject, defaults to active, and queries by filters", async () => {
  const source = await readFile(jsPath, "utf8");

  function makeSelect(initialOptions = []) {
    return {
      options: [...initialOptions],
      value: "",
      replaceChildren(...items) {
        this.options = [...items];
        this.value = this.options[0]?.value ?? "";
      },
      add(option) {
        this.options.push(option);
        if (this.options.length === 1) this.value = option.value;
      },
    };
  }

  class MockOption {
    constructor(text, value) {
      this.text = text;
      this.value = value;
      this.disabled = false;
    }
  }

  const selects = {
    recordSchoolFilter: makeSelect([new MockOption("All schools", "")]),
    recordYearFilter: makeSelect([new MockOption("All years", "")]),
    recordClassFilter: makeSelect([new MockOption("All classes", "")]),
    recordTermFilter: makeSelect([new MockOption("All semesters", "")]),
    recordPeriodFilter: makeSelect([new MockOption("All assessment", "")]),
    recordSubjectFilter: makeSelect([new MockOption("All subjects", "")]),
  };

  const context = vm.createContext({
    document: {
      addEventListener() {},
      getElementById(id) {
        return selects[id] || null;
      },
    },
    Option: MockOption,
    Intl,
    URLSearchParams,
    getAssessmentPeriodKey(name) {
      return `period:${String(name || "").toLowerCase()}`;
    },
    getAssessmentPeriodLabel(name) {
      return String(name || "");
    },
    getAssessmentPeriodNumber() {
      return 1;
    },
  });

  vm.runInContext(
    `${source}\nglobalThis.gradesTestApi = { parentRecordState, buildCascadingActiveFilters, loadFilteredGradesData };`,
    context,
  );

  const {
    parentRecordState,
    buildCascadingActiveFilters,
    loadFilteredGradesData,
  } = context.gradesTestApi;

  parentRecordState.view = "grades";
  parentRecordState.gradesInitialized = false;
  parentRecordState.student = {
    id: "stu-1",
    school_id: "school-2",
    class_id: "class-2",
  };
  parentRecordState.schools = new Map([
    ["school-1", "Old School"],
    ["school-2", "Active School"],
  ]);
  parentRecordState.gradesFilterRows = [
    {
      grades: {
        school_id: "school-1",
        academic_year_id: "year-1",
        class_id: "class-1",
        term_id: "term-1",
        subject_id: "sub-1",
        assessment_id: "assess-1",
        academic_years: { id: "year-1", year_label: "2025-2026", status: "inactive" },
        classes: { id: "class-1", name: "Grade 9", status: "inactive" },
        terms: { id: "term-1", name: "1st Semester", status: "inactive" },
        subjects: { id: "sub-1", name: "History" },
        assessments: { id: "assess-1", name: "1st Period" },
      },
    },
    {
      grades: {
        school_id: "school-2",
        academic_year_id: "year-2",
        class_id: "class-2",
        term_id: "term-3",
        subject_id: "sub-2",
        assessment_id: "assess-2",
        academic_years: { id: "year-2", year_label: "2026-2027", status: "active" },
        classes: { id: "class-2", name: "Grade 10", status: "active" },
        terms: { id: "term-3", name: "2nd Semester", status: "active" },
        subjects: { id: "sub-2", name: "Mathematics" },
        assessments: { id: "assess-2", name: "1st Period" },
      },
    },
  ];

  buildCascadingActiveFilters("grades");

  for (const id of [
    "recordSchoolFilter",
    "recordYearFilter",
    "recordClassFilter",
    "recordTermFilter",
  ]) {
    assert.ok(
      selects[id].options.every((opt) => opt.value !== ""),
      `${id} must not include an empty/All option`,
    );
  }
  assert.equal(selects.recordPeriodFilter.options[0].value, "");
  assert.equal(selects.recordPeriodFilter.options[0].text, "All assessment");
  assert.equal(selects.recordPeriodFilter.value, "");

  assert.equal(selects.recordSubjectFilter.options[0].value, "");
  assert.equal(selects.recordSubjectFilter.options[0].text, "All subjects");
  assert.equal(selects.recordSubjectFilter.value, "");

  assert.deepEqual(JSON.parse(selects.recordSchoolFilter.value), ["school-2"]);
  assert.deepEqual(JSON.parse(selects.recordYearFilter.value), ["year-2"]);
  assert.deepEqual(JSON.parse(selects.recordClassFilter.value), ["class-2"]);
  assert.deepEqual(JSON.parse(selects.recordTermFilter.value), ["term-3"]);

  const recordedQueries = [];
  const mockClient = {
    from(table) {
      const filters = [];
      const builder = {
        select() {
          return builder;
        },
        eq(col, val) {
          filters.push(["eq", col, val]);
          return builder;
        },
        in(col, vals) {
          filters.push(["in", col, vals]);
          return builder;
        },
        order() {
          return builder;
        },
        then(resolve) {
          recordedQueries.push({ table, filters });
          if (table === "grade_records") {
            return Promise.resolve(
              resolve({
                data: [{ id: "gr-1", score: 95, grades: { created_by: "teacher-1" } }],
                error: null,
              }),
            );
          }
          return Promise.resolve(
            resolve({
              data: [{ id: "teacher-1", full_name: "Teacher One", role: "teacher" }],
              error: null,
            }),
          );
        },
      };
      return builder;
    },
  };

  await loadFilteredGradesData(mockClient, "stu-1");

  assert.equal(recordedQueries.length, 2);
  assert.equal(recordedQueries[0].table, "grade_records");
  assert.deepEqual(recordedQueries[0].filters, [
    ["eq", "student_id", "stu-1"],
    ["eq", "grades.status", "submitted"],
    ["eq", "grades.school_id", "school-2"],
    ["eq", "grades.academic_year_id", "year-2"],
    ["eq", "grades.class_id", "class-2"],
    ["eq", "grades.term_id", "term-3"],
  ]);
  assert.equal(recordedQueries[1].table, "profiles");
  assert.deepEqual(JSON.parse(JSON.stringify(recordedQueries[1].filters)), [
    ["in", "id", ["teacher-1"]],
  ]);
  assert.equal(parentRecordState.grades.length, 1);
  assert.equal(parentRecordState.gradeCreators.get("teacher-1")?.full_name, "Teacher One");
});
