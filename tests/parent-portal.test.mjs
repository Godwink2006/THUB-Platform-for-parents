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
    window: {
      formatSchoolMoney(value, currencyCode) {
        return `${currencyCode || "USD"} ${Number(value || 0).toFixed(2)}`;
      },
    },
    getAssessmentPeriodKey(name) {
      const number = String(name || "").match(/\d+/)?.[0];
      return number ? `period-${number}` : `name-${String(name || "").toLowerCase()}`;
    },
    getAssessmentPeriodLabel(name) {
      return String(name || "Assessment period");
    },
  });
  vm.runInContext(
    `${source}\nglobalThis.helpers = { parentEscape, parseBreakdown, renderFeesAndPayments, renderAttendance, renderGrades, pickNewestParentTimetable, compareParentPayments, buildParentSchoolMap, getParentRecordContext, matchesParentRecordFilters, parentStatusClass, parentRecordState };`,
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
  assert.equal(context.periodId, "name-midterm");
  assert.equal(context.subjectName, "Mathematics");
  assert.equal(context.subjectId, "subject-1");
  assert.equal(
    helpers.matchesParentRecordFilters(context, { periodId: "name-midterm" }),
    true,
  );
  assert.equal(
    helpers.matchesParentRecordFilters(context, { periodId: "name-final" }),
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

test("attendance page reuses its loaded rows when filters change", async () => {
  const source = await readFile(jsPath, "utf8");
  assert.match(
    source,
    /parentRecordState\.attendance = attendanceMetaResult\.data \|\| \[\]/,
  );
  const handler = source.slice(
    source.indexOf("async function handleCascadingFilterChange"),
    source.indexOf("function renderParentRecords", source.indexOf("async function handleCascadingFilterChange")),
  );
  assert.match(handler, /if \(type === "attendance"\) \{\s*renderParentRecords\(\);\s*return;/);
  assert.doesNotMatch(handler, /loadFilteredAttendanceData/);
});

test("attendance read performance patch indexes the parent RLS lookup paths", async () => {
  const sql = await readFile(
    path.join(projectRoot, "supabase", "parent_attendance_read_indexes.sql"),
    "utf8",
  );
  assert.match(sql, /attendance_records \(student_id, attendance_id\)/i);
  assert.match(sql, /attendance_records \(attendance_id, student_id\)/i);
  assert.match(sql, /parent_student_links \(parent_user_id, student_id\)[\s\S]*?where status = 'active'/i);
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
  assert.match(sql, /g\.category_id = p_id/);
  assert.doesNotMatch(sql, /g\.assessment_category_id/);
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
    sql.includes("private.current_profile_role()"),
    "role checks must avoid recursive profiles RLS queries",
  );
  assert.ok(
    /create policy "parent_portal_attendance_records_select_scope"[\s\S]*?as restrictive for select/i.test(sql),
    "attendance rows must be restricted to linked parents",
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
  assert.match(dashboardHtml, /id="parentPhoto"/);
  assert.match(recordsHtml, /id="recordStudentPhoto"/);
  assert.match(dashboard, /parsedPhotoUrl\.protocol/);
  assert.match(records, /parsedPhotoUrl\.protocol/);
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

test("attendance filters default to the active records and keep All options for semester, assessment, and subject", async () => {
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
  ]) {
    assert.ok(
      selects[id].options.every((opt) => opt.value !== ""),
      `${id} must not include an empty/All option`,
    );
  }
  assert.equal(selects.recordTermFilter.options[0].value, "");
  assert.equal(selects.recordTermFilter.options[0].text, "All semesters");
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

test("grades filters default to the active records and keep All options for semester, assessment, and subject", async () => {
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
  ]) {
    assert.ok(
      selects[id].options.every((opt) => opt.value !== ""),
      `${id} must not include an empty/All option`,
    );
  }
  assert.equal(selects.recordTermFilter.options[0].value, "");
  assert.equal(selects.recordTermFilter.options[0].text, "All semesters");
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

test("parent portal logout paths disable push notifications before signing out and recommend disabling on shared devices", async () => {
  const [settingsHtml, pushJs, utilsJs, loginJs, portalJs, dashboardJs] = await Promise.all([
    readFile(path.join(projectRoot, "html", "parent-settings.html"), "utf8"),
    readFile(path.join(projectRoot, "js", "push-notifications.js"), "utf8"),
    readFile(path.join(projectRoot, "js", "utils.js"), "utf8"),
    readFile(path.join(projectRoot, "js", "login.js"), "utf8"),
    readFile(path.join(projectRoot, "js", "parent-portal.js"), "utf8"),
    readFile(path.join(projectRoot, "js", "parent-dashboard.js"), "utf8"),
  ]);

  assert.match(settingsHtml, /Push notifications on this device will be turned off/i);
  assert.match(settingsHtml, /before logging out on a shared/i);
  assert.match(pushJs, /before logging out on a shared device/i);

  assert.match(portalJs, /disablePushNotificationsForCurrentUser[\s\S]{0,120}auth\.signOut/);
  assert.match(dashboardJs, /disablePushNotificationsForCurrentUser[\s\S]{0,120}auth\.signOut/);

  const loginSignOutContexts = [...loginJs.matchAll(/[\s\S]{0,160}auth\.signOut\(\)/g)];
  assert.equal(loginSignOutContexts.length, 6);
  for (const match of loginSignOutContexts) {
    assert.match(match[0], /disablePushNotificationsForCurrentUser/);
  }

  const raceFnMatch = utilsJs.match(/function racePushCleanupTimeout\(task, ms = 3500\) \{[\s\S]*?\r?\n\}/);
  const disableFnMatch = utilsJs.match(
    /window\.disablePushNotificationsForCurrentUser = async function \([\s\S]*?\r?\n\};/,
  );
  const forceLogoutMatch = utilsJs.match(/window\.forceLogout = async function \(\) \{[\s\S]*?\r?\n\};/);
  assert.ok(raceFnMatch && disableFnMatch && forceLogoutMatch, "Push cleanup helpers exist in parent js/utils.js");

  const callOrder = [];
  let deleteArgs = null;
  let unsubscribeCount = 0;

  const mockClient = {
    auth: {
      async getSession() {
        return { data: { session: { user: { id: "parent-1" } } } };
      },
      async signOut() {
        callOrder.push("signOut");
        return { error: null };
      },
    },
    from(table) {
      assert.equal(table, "push_subscriptions");
      return {
        delete() {
          return {
            eq(col, val) {
              assert.equal(col, "user_id");
              assert.equal(val, "parent-1");
              return {
                async in(inCol, vals) {
                  callOrder.push("deletePushRows");
                  deleteArgs = { inCol, vals };
                  return { error: null };
                },
              };
            },
          };
        },
      };
    },
  };

  const sandbox = {
    window: {
      PushManager: function PushManager() {},
      supabaseClient: mockClient,
      clearAuthContext() {
        callOrder.push("clearAuthContext");
      },
      location: {
        pathname: "/html/parent-settings.html",
        replace(url) {
          callOrder.push(`replace:${url}`);
        },
      },
    },
    localStorage: { clear() {} },
    sessionStorage: { clear() {} },
    navigator: {
      serviceWorker: {
        async getRegistrations() {
          return [
            {
              pushManager: {
                async getSubscription() {
                  return {
                    endpoint: "https://push.example.test/parent-sub-1",
                    async unsubscribe() {
                      callOrder.push("unsubscribe");
                      unsubscribeCount += 1;
                      return true;
                    },
                  };
                },
              },
            },
          ];
        },
      },
    },
    isLoginPage: () => false,
    console: { warn() {} },
    setTimeout,
    clearTimeout,
    Promise,
    Set,
  };

  vm.createContext(sandbox);
  vm.runInContext(
    `${raceFnMatch[0]}\n${disableFnMatch[0]}\n${forceLogoutMatch[0]}`,
    sandbox,
  );

  await sandbox.window.forceLogout();

  assert.equal(deleteArgs?.inCol, "endpoint");
  assert.deepEqual(Array.from(deleteArgs?.vals || []), ["https://push.example.test/parent-sub-1"]);
  assert.equal(unsubscribeCount, 1);
  assert.deepEqual(callOrder, [
    "deletePushRows",
    "unsubscribe",
    "clearAuthContext",
    "signOut",
    "replace:/index.html",
  ]);
});

test("parent alerts center categorizes urgency notifications, highlights urgent cards, and provides deep links", async () => {
  const [notifJs, portalCss] = await Promise.all([
    readFile(path.join(projectRoot, "js", "parent-notifications.js"), "utf8"),
    readFile(path.join(projectRoot, "css", "parent-portal.css"), "utf8"),
  ]);

  const sandbox = {
    document: { addEventListener() {} },
    window: {},
    Date,
    Intl,
  };
  vm.createContext(sandbox);
  vm.runInContext(
    `${notifJs}
    globalThis.__parentAlertsHelpers = { getNotificationMeta };`,
    sandbox,
  );
  const { getNotificationMeta } = sandbox.__parentAlertsHelpers;

  assert.deepEqual(JSON.parse(JSON.stringify(getNotificationMeta("attendance_absence_streak"))), {
    label: "Urgent absence",
    icon: "fa-triangle-exclamation",
    urgent: true,
    href: "parent-message-attendance.html",
    actionLabel: "Send excuse",
  });
  assert.deepEqual(JSON.parse(JSON.stringify(getNotificationMeta("attendance_absent"))), {
    label: "Absence",
    icon: "fa-triangle-exclamation",
    urgent: true,
    href: "parent-records.html",
    actionLabel: "View attendance",
  });
  assert.deepEqual(JSON.parse(JSON.stringify(getNotificationMeta("attendance_present"))), {
    label: "Present",
    icon: "fa-calendar-check",
    href: "parent-records.html",
    actionLabel: "View attendance",
  });
  assert.deepEqual(JSON.parse(JSON.stringify(getNotificationMeta("library_due_alert"))), {
    label: "Library alert",
    icon: "fa-book-open",
    urgent: true,
    href: "parent-records.html",
    actionLabel: "View records",
  });
  assert.deepEqual(JSON.parse(JSON.stringify(getNotificationMeta("parent_fee_due_reminder"))), {
    label: "Fee due reminder",
    icon: "fa-file-invoice-dollar",
    urgent: true,
    href: "parent-records.html",
    actionLabel: "View fees",
  });
  assert.deepEqual(JSON.parse(JSON.stringify(getNotificationMeta("parent_front_desk_pickup"))), {
    label: "Front desk alert",
    icon: "fa-shield-halved",
    urgent: true,
    href: "parent-dashboard.html",
    actionLabel: "Open dashboard",
  });

  assert.match(notifJs, /subscribeToParentNotifications/);
  assert.match(portalCss, /\.parent-notification-card\.is-urgent/);
  assert.match(portalCss, /\.parent-notif-action-btn\.is-primary/);
});

test("parent notification read and delete handlers check affected rows and surface blocked mutations", async () => {
  const notifJs = await readFile(
    path.join(projectRoot, "js", "parent-notifications.js"),
    "utf8",
  );

  const elements = new Map();
  function makeEl(tag, id = "") {
    const listeners = {};
    const attrs = {};
    const cls = new Set();
    const children = [];
    const el = {
      tagName: String(tag).toUpperCase(),
      id,
      dataset: {},
      style: {},
      hidden: false,
      disabled: false,
      textContent: "",
      href: "",
      dateTime: "",
      children,
      classList: {
        add: (c) => cls.add(c),
        remove: (c) => cls.delete(c),
        toggle: (c, f) => (f ? cls.add(c) : cls.delete(c)),
        contains: (c) => cls.has(c),
      },
      setAttribute: (k, v) => { attrs[k] = String(v); },
      getAttribute: (k) => attrs[k] ?? null,
      removeAttribute: (k) => { delete attrs[k]; },
      addEventListener: (ev, fn) => {
        (listeners[ev] = listeners[ev] || []).push(fn);
      },
      dispatchEvent: async (ev) => {
        for (const fn of listeners[ev.type] || []) {
          await fn(ev);
        }
      },
      append: (...nodes) => { children.push(...nodes); },
      replaceChildren: (...nodes) => {
        children.length = 0;
        children.push(...nodes);
      },
      querySelector: () => null,
      remove: () => {},
    };
    if (id) elements.set(id, el);
    return el;
  }

  const list = makeEl("div", "parentNotificationsList");
  makeEl("span", "parentNotifUnreadCount");
  const markAllBtn = makeEl("button", "markAllNotificationsReadBtn");
  const clearReadBtn = makeEl("button", "clearReadNotificationsBtn");

  let rows = [
    {
      id: "n1",
      title: "Absence",
      message: "Absent today",
      type: "attendance_absent",
      is_read: false,
      created_at: "2027-01-02T01:00:00Z",
    },
    {
      id: "n2",
      title: "Fee Notice",
      message: "Fee due soon",
      type: "parent_fee_due_reminder",
      is_read: false,
      created_at: "2027-01-02T02:00:00Z",
    },
  ];
  let blockMutations = true;
  const toasts = [];
  const client = {
    from() {
      const ctx = { op: "select", eqs: [], selected: false, single: false };
      const builder = {
        select() {
          ctx.selected = true;
          return builder;
        },
        update() {
          ctx.op = "update";
          return builder;
        },
        delete() {
          ctx.op = "delete";
          return builder;
        },
        eq(k, v) {
          ctx.eqs.push([k, v]);
          return builder;
        },
        order() { return builder; },
        limit() { return Promise.resolve({ data: [...rows], error: null }); },
        maybeSingle() {
          ctx.single = true;
          return builder.then((v) => v);
        },
        then(res, rej) {
          if (blockMutations && (ctx.op === "update" || ctx.op === "delete")) {
            return Promise.resolve({ data: ctx.single ? null : [], error: null }).then(res, rej);
          }
          if (ctx.op === "update") {
            const idEq = ctx.eqs.find(([k]) => k === "id")?.[1];
            const affected = rows.filter((r) => !idEq || r.id === idEq);
            rows = rows.map((r) => (idEq ? (r.id === idEq ? { ...r, is_read: true } : r) : { ...r, is_read: true }));
            return Promise.resolve({
              data: ctx.single ? (affected[0] ? { id: affected[0].id } : null) : affected.map((r) => ({ id: r.id })),
              error: null,
            }).then(res, rej);
          }
          if (ctx.op === "delete") {
            const idEq = ctx.eqs.find(([k]) => k === "id")?.[1];
            const readEq = ctx.eqs.find(([k]) => k === "is_read")?.[1];
            const affected = rows.filter((r) => (idEq ? r.id === idEq : r.is_read === readEq));
            rows = rows.filter((r) => (idEq ? r.id !== idEq : r.is_read !== readEq));
            return Promise.resolve({
              data: ctx.single ? (affected[0] ? { id: affected[0].id } : null) : affected.map((r) => ({ id: r.id })),
              error: null,
            }).then(res, rej);
          }
          return Promise.resolve({ data: rows, error: null }).then(res, rej);
        },
      };
      return builder;
    },
    channel() {
      return {
        on() { return this; },
        subscribe() { return this; },
      };
    },
    removeChannel: async () => {},
  };

  let domReady = null;
  const sandbox = {
    document: {
      body: { classList: { remove() {} } },
      documentElement: { style: {} },
      addEventListener(ev, fn) {
        if (ev === "DOMContentLoaded") domReady = fn;
      },
      getElementById: (id) => elements.get(id) || null,
      querySelectorAll: () => [],
      querySelector: () => null,
      createElement: (tag) => makeEl(tag),
    },
    window: {
      supabaseClient: client,
      getAuthContext: async () => ({ user: { id: "parent-1" }, profile: { role: "parent", status: "active" } }),
      showToast: (message, type) => toasts.push({ message, type }),
      updateParentAlertsNavBadge() {},
      addEventListener() {},
      location: { assign() {}, replace() {} },
    },
    console: { error() {}, warn() {} },
    setTimeout,
    clearTimeout,
    Date,
    Set,
  };

  vm.createContext(sandbox);
  vm.runInContext(notifJs, sandbox);
  await domReady();

  // Blocked RLS (0 rows returned): must surface error and preserve state
  const card1MarkRead = list.children[0].children[1].children[3].children.find((b) => b.textContent === "Mark read");
  await card1MarkRead.dispatchEvent({ type: "click" });
  const card1Delete = list.children[0].children[1].children[3].children.find((b) => b.textContent === "Delete");
  await card1Delete.dispatchEvent({ type: "click" });
  assert.equal(list.children.length, 2);
  assert.equal(card1MarkRead.disabled, false);
  assert.equal(card1Delete.disabled, false);
  assert.equal(toasts[0]?.type, "error");
  assert.equal(toasts[1]?.type, "error");

  // Unblocked mutations: single mark-read, mark-all-read, delete, and clear-read succeed
  blockMutations = false;
  await card1MarkRead.dispatchEvent({ type: "click" });
  assert.equal(rows[0].is_read, true);
  await markAllBtn.dispatchEvent({ type: "click" });
  assert.equal(rows.every((r) => r.is_read), true);
  const firstDelete = list.children[0].children[1].children[3].children.find((b) => b.textContent === "Delete");
  await firstDelete.dispatchEvent({ type: "click" });
  assert.equal(rows.length, 1);
  await clearReadBtn.dispatchEvent({ type: "click" });
  assert.equal(rows.length, 0);
});

test("attendance, fees, grades, and timetable order newer records and active academic years first", async () => {
  const helpers = await loadParentRecordHelpers();
  helpers.parentRecordState.schools = new Map([["school-1", "Test School"]]);
  helpers.parentRecordState.gradeCreators = new Map();
  helpers.parentRecordState.attendanceAuthors = new Map();

  // 1. Attendance: newer session date comes first, then newer created_at / later period
  const attendanceHtml = helpers.renderAttendance([
    {
      id: "att-old",
      status: "Present",
      created_at: "2026-12-01T10:00:00Z",
      attendance: {
        date: "2026-12-01",
        school_id: "school-1",
        subjects: { name: "History" },
        periods: { start_time: "08:00", end_time: "08:45" },
      },
    },
    {
      id: "att-same-day-earlier",
      status: "Present",
      created_at: "2027-01-02T08:00:00Z",
      attendance: {
        date: "2027-01-02",
        school_id: "school-1",
        subjects: { name: "Biology" },
        periods: { start_time: "08:00", end_time: "08:45" },
      },
    },
    {
      id: "att-newest",
      status: "Late",
      created_at: "2027-01-02T10:00:00Z",
      attendance: {
        date: "2027-01-02",
        school_id: "school-1",
        subjects: { name: "Chemistry" },
        periods: { start_time: "09:30", end_time: "10:15" },
      },
    },
  ]);
  const attChemIdx = attendanceHtml.indexOf("Chemistry");
  const attBioIdx = attendanceHtml.indexOf("Biology");
  const attHistIdx = attendanceHtml.indexOf("History");
  assert.ok(attChemIdx !== -1 && attBioIdx !== -1 && attHistIdx !== -1);
  assert.ok(attChemIdx < attBioIdx && attBioIdx < attHistIdx);

  // 2. Fees & Payments: newer academic year/semester fee balance and latest payment first
  helpers.parentRecordState.payments = [
    {
      id: "pay-old",
      student_fee_id: "fee-new",
      amount: 25,
      payment_date: "2026-12-15",
      created_at: "2026-12-15T09:00:00Z",
      reference_number: "REF-OLD",
    },
    {
      id: "pay-same-day-early",
      student_fee_id: "fee-new",
      amount: 40,
      payment_date: "2027-01-02",
      created_at: "2027-01-02T08:15:00Z",
      reference_number: "REF-AM",
    },
    {
      id: "pay-newest",
      student_fee_id: "fee-new",
      amount: 60,
      payment_date: "2027-01-02",
      created_at: "2027-01-02T14:30:00Z",
      reference_number: "REF-PM",
    },
  ];
  const feesHtml = helpers.renderFeesAndPayments([
    {
      id: "fee-old",
      school_id: "school-1",
      total_fees: 100,
      total_paid: 100,
      balance: 0,
      status: "Paid",
      created_at: "2025-09-01T08:00:00Z",
      academic_years: { year_label: "2025/2026" },
      classes: { name: "Grade 9" },
      terms: { name: "1st Semester" },
    },
    {
      id: "fee-new",
      school_id: "school-1",
      total_fees: 200,
      total_paid: 125,
      balance: 75,
      status: "Partial",
      created_at: "2026-09-01T08:00:00Z",
      academic_years: { year_label: "2026/2027" },
      classes: { name: "Grade 10" },
      terms: { name: "2nd Semester" },
    },
  ]);
  assert.ok(feesHtml.indexOf("2026/2027") < feesHtml.indexOf("2025/2026"));
  const pmIdx = feesHtml.indexOf("REF-PM");
  const amIdx = feesHtml.indexOf("REF-AM");
  const oldPayIdx = feesHtml.indexOf("REF-OLD");
  assert.ok(pmIdx !== -1 && amIdx !== -1 && oldPayIdx !== -1);
  assert.ok(pmIdx < amIdx && amIdx < oldPayIdx);

  // 3. Grades: subject with newest grade comes first, and newest row inside subject comes first
  const gradesHtml = helpers.renderGrades([
    {
      id: "gr-art",
      score: 88,
      created_at: "2026-11-10T09:00:00Z",
      grades: {
        date_recorded: "2026-11-10",
        subjects: { name: "Art" },
        assessments: { name: "1st Period" },
        assessment_categories: { name: "Project", marks: 100 },
      },
    },
    {
      id: "gr-math-old",
      score: 79,
      created_at: "2026-12-01T09:00:00Z",
      grades: {
        date_recorded: "2026-12-01",
        subjects: { name: "Physics" },
        assessments: { name: "1st Period" },
        assessment_categories: { name: "Older Quiz", marks: 100 },
      },
    },
    {
      id: "gr-math-new",
      score: 96,
      created_at: "2027-01-02T11:00:00Z",
      grades: {
        date_recorded: "2027-01-02",
        subjects: { name: "Physics" },
        assessments: { name: "2nd Period" },
        assessment_categories: { name: "Newest Exam", marks: 100 },
      },
    },
  ]);
  assert.ok(gradesHtml.indexOf("Physics") < gradesHtml.indexOf("Art"));
  assert.ok(gradesHtml.indexOf("Newest Exam") < gradesHtml.indexOf("Older Quiz"));

  // 4. Timetable: prefers active academic year and newest academic year/created_at
  const picked = helpers.pickNewestParentTimetable([
    {
      id: "tt-old-year",
      created_at: "2027-01-01T08:00:00Z",
      academic_years: { year_label: "2025/2026", status: "inactive" },
    },
    {
      id: "tt-active-older",
      created_at: "2026-08-15T08:00:00Z",
      academic_years: { year_label: "2026/2027", status: "active" },
    },
    {
      id: "tt-active-newest",
      created_at: "2027-01-02T09:00:00Z",
      academic_years: { year_label: "2026/2027", status: "active" },
    },
  ]);
  assert.equal(picked?.id, "tt-active-newest");
});

test("report cards and grade sheets order newest sent records and latest versions first", async () => {
  const reportJs = await readFile(
    path.join(projectRoot, "js", "parent-report-cards.js"),
    "utf8",
  );

  const elements = new Map();
  function makeEl(tag, id = "") {
    const attrs = {};
    const children = [];
    const listeners = {};
    const cls = new Set();
    const el = {
      tagName: String(tag).toUpperCase(),
      id,
      type: "",
      dataset: {},
      value: "",
      disabled: false,
      hidden: false,
      textContent: "",
      options: [],
      children,
      classList: {
        toggle: (c, f) => (f ? cls.add(c) : cls.delete(c)),
        contains: (c) => cls.has(c),
      },
      setAttribute: (k, v) => { attrs[k] = String(v); },
      add(option) {
        this.options.push(option);
        if (this.options.length === 1) this.value = option.value;
      },
      append: (...nodes) => { children.push(...nodes); },
      replaceChildren(...nodes) {
        children.length = 0;
        children.push(...nodes);
        if (tag === "select") {
          this.options = [...nodes];
          this.value = nodes[0]?.value ?? "";
        }
      },
      addEventListener(ev, fn) {
        (listeners[ev] = listeners[ev] || []).push(fn);
      },
      querySelectorAll: () => [],
      remove() {},
    };
    if (id) elements.set(id, el);
    return el;
  }

  class MockOption {
    constructor(text, value) {
      this.text = text;
      this.value = value;
    }
  }

  const select = makeEl("select", "parentReportSelect");
  const versionSelect = makeEl("select", "parentReportVersion");
  const list = makeEl("div", "parentReportList");
  makeEl("button", "parentReportPrint");
  makeEl("p", "parentReportStatus");
  makeEl("div", "parentReportContent");
  makeEl("div", "parentReportPreviewHeading");
  makeEl("label", "parentReportVersionPicker");

  const reportRows = [
    {
      id: "gs-old",
      report_type: "grade_sheet",
      academic_year_id: "y-2026",
      scope_key: "gs-p1",
      version: 1,
      sent_at: "2026-12-20T10:00:00Z",
      report_data: { period: { year_label: "2026/2027", term_label: "1st Semester", assessment_label: "1st Period" } },
    },
    {
      id: "rc-v1",
      report_type: "report_card",
      academic_year_id: "y-2026",
      scope_key: "rc-s1",
      version: 1,
      sent_at: "2027-01-01T10:00:00Z",
      report_data: { period: { year_label: "2026/2027", term_label: "1st Semester" } },
    },
    {
      id: "rc-v2",
      report_type: "report_card",
      academic_year_id: "y-2026",
      scope_key: "rc-s1",
      version: 2,
      sent_at: "2027-01-02T12:00:00Z",
      report_data: { period: { year_label: "2026/2027", term_label: "1st Semester" } },
    },
  ];

  const client = {
    from(table) {
      const builder = {
        select() { return builder; },
        eq() { return builder; },
        order() { return builder; },
        maybeSingle() {
          return Promise.resolve({ data: { student_id: "stu-1", school_id: "school-1" }, error: null });
        },
        then(res) {
          if (table === "student_report_cards") {
            return Promise.resolve({ data: [...reportRows], error: null }).then(res);
          }
          return Promise.resolve({ data: [], error: null }).then(res);
        },
      };
      return builder;
    },
  };

  let domReady = null;
  const sandbox = {
    document: {
      body: { classList: { remove() {} } },
      documentElement: { style: {} },
      addEventListener(ev, fn) { if (ev === "DOMContentLoaded") domReady = fn; },
      getElementById: (id) => elements.get(id) || null,
      querySelectorAll: () => [],
      querySelector: () => null,
      createElement: (tag) => makeEl(tag),
    },
    window: {
      supabaseClient: client,
      getAuthContext: async () => ({ user: { id: "parent-1" }, profile: { role: "parent", status: "active" } }),
      ParentReportSnapshot: { render: () => makeEl("article") },
      location: { replace() {} },
    },
    sessionStorage: { getItem: () => "stu-1" },
    Option: MockOption,
    console: { error() {}, warn() {} },
    Date,
    Intl,
    Map,
  };

  vm.createContext(sandbox);
  vm.runInContext(reportJs, sandbox);
  await domReady();

  assert.equal(list.children[0].dataset.reportId, "rc-v2");
  assert.equal(list.children[1].dataset.reportId, "gs-old");
  assert.equal(select.value, "rc-v2");
  assert.deepEqual(
    versionSelect.options.map((opt) => opt.value),
    ["rc-v2", "rc-v1"],
  );
});
