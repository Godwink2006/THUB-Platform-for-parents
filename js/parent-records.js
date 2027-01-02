const parentRecordStorageKey = "tHubParentSelectedStudentId";
const parentRecordViews = new Set([
  "fees",
  "attendance",
  "grades",
  "timetable",
]);
function getOneRelation(value) {
  return Array.isArray(value) ? (value[0] ?? null) : (value ?? null);
}
let parentRecordState = {
  view: "fees",
  fees: [],
  feeFilterRows: [],
  feesInitialized: false,
  feesLoadToken: 0,
  payments: [],
  attendance: [],
  visibleAttendance: [],
  attendanceFilterRows: [],
  attendanceInitialized: false,
  attendanceLoadToken: 0,
  grades: [],
  gradesFilterRows: [],
  gradesInitialized: false,
  gradesLoadToken: 0,
  gradeCreators: new Map(),
  timetable: null,
  timetableLessons: [],
  timetableBlockedForEnrollment: false,
  student: null,
  schools: new Map(),
  timetableTeachers: new Map(),
};

document.addEventListener("DOMContentLoaded", initializeParentRecords);
document
  .getElementById?.("parentRecordsContent")
  ?.addEventListener("click", (event) => {
    if (event.target.closest("[data-fees-print-all]")) {
      printParentFeeBalances();
      return;
    }
    if (event.target.closest("[data-grades-print-all]")) {
      printParentGrades(parentRecordState.visibleGrades || []);
      return;
    }
    if (event.target.closest("[data-timetable-print]")) {
      printParentTimetable();
      return;
    }
    const attendanceButton = event.target.closest(
      "[data-attendance-print-all]",
    );
    if (attendanceButton) {
      printParentAttendanceRecords(parentRecordState.visibleAttendance);
      return;
    }
    const button = event.target.closest("[data-payment-receipt]");
    if (!button) return;
    const payment = parentRecordState.payments.find(
      (row) => String(row.id) === button.dataset.paymentReceipt,
    );
    const fee = parentRecordState.fees.find(
      (row) => String(row.id) === String(payment?.student_fee_id),
    );
    if (payment && fee) openParentPaymentReceipt(payment, fee);
  });

async function initializeParentRecords() {
  const client = window.supabaseClient;
  const content = document.getElementById("parentRecordsContent");
  if (!client || !content) return;

  const params = new URLSearchParams(window.location.search);
  const requestedView = params.get("view");
  parentRecordState.view = parentRecordViews.has(requestedView)
    ? requestedView
    : "fees";
  document.querySelectorAll("[data-parent-nav]").forEach((link) => {
    const active = link.dataset.parentNav === "academics";
    link.classList.toggle("is-active", active);
    if (active) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  document.getElementById("recordViewTitle").textContent = {
    fees: "Fees & payments",
    attendance: "Attendance",
    grades: "Grades",
    timetable: "Class timetable",
  }[parentRecordState.view];

  try {
    const authCtx =
      typeof window.getAuthContext === "function"
        ? await window.getAuthContext()
        : null;
    let user = authCtx?.user;
    let profile = authCtx?.profile;

    if (!user) {
      const { data, error: authError } = await client.auth.getUser();
      if (authError || !data?.user) {
        window.location.replace("/index.html");
        return;
      }
      user = data.user;
    }

    if (!profile) {
      const { data, error: profileError } = await client
        .from("profiles")
        .select("id, full_name, role, status")
        .eq("id", user.id)
        .single();
      if (profileError) throw profileError;
      profile = data;
    }

    if (
      profile.role !== "parent" ||
      String(profile.status).toLowerCase() !== "active"
    ) {
      await window.disablePushNotificationsForCurrentUser?.(client);
      await client.auth.signOut();
      window.location.replace("/index.html");
      return;
    }

    const selectedStudentId = sessionStorage.getItem(parentRecordStorageKey);
    if (!selectedStudentId) {
      showParentRecordsMessage(
        "Choose a student from your dashboard before opening their records.",
        true,
      );
      return;
    }
    const [
      { data: link, error: linkError },
      { data: student, error: studentError },
    ] = await Promise.all([
      client
        .from("parent_student_links")
        .select("student_id")
        .eq("parent_user_id", user.id)
        .eq("student_id", selectedStudentId)
        .eq("status", "active")
        .maybeSingle(),
      client
        .from("students")
        .select(
          "id, student_id, school_id, class_id, classes:class_id(name), schools:school_id(id, school_name), profiles(full_name, photo_url)",
        )
        .eq("id", selectedStudentId)
        .single(),
    ]);
    if (linkError) throw linkError;
    if (!link) {
      sessionStorage.removeItem(parentRecordStorageKey);
      showParentRecordsMessage(
        "That student is no longer linked to your account. Choose an available student from the dashboard.",
        true,
      );
      return;
    }
    if (studentError) throw studentError;
    parentRecordState.student = student;
    document.getElementById("recordStudentName").textContent =
      student.profiles?.full_name || "Student";
    setRecordStudentPhoto(
      document.getElementById("recordStudentPhoto"),
      student.profiles?.photo_url,
      student.profiles?.full_name || "Student",
    );
    document.getElementById("recordStudentDetails").textContent =
      `Student ID: ${student.student_id || "Not assigned"} · Class: ${student.classes?.name || "Not assigned"} · School: ${student.schools?.school_name || "Not available"}`;

    await loadParentRecordData(client, selectedStudentId, student);
    const filtersEl = document.getElementById("recordFilters");
    filtersEl.hidden = false;
    filtersEl.dataset.view = parentRecordState.view;
    if (
      parentRecordState.view === "fees" ||
      parentRecordState.view === "attendance" ||
      parentRecordState.view === "grades"
    ) {
      document
        .querySelectorAll("#recordFilters select")
        .forEach((select) =>
          select.addEventListener("change", (event) =>
            handleCascadingFilterChange(
              client,
              selectedStudentId,
              event.target.id,
            ),
          ),
        );
    } else {
      buildParentRecordFilters();
      document
        .querySelectorAll("#recordFilters select")
        .forEach((select) =>
          select.addEventListener("change", renderParentRecords),
        );
    }
    renderParentRecords();
  } catch (error) {
    showParentRecordsMessage(
      "Unable to load this information at this time. Please try again later or contact school administration.",
      true,
    );
  }
}

async function loadParentRecordData(
  client,
  studentId,
  student = parentRecordState.student,
) {
  if (parentRecordState.view === "timetable") {
    parentRecordState.timetable = null;
    parentRecordState.timetableLessons = [];
    parentRecordState.timetableTeachers = new Map();
    parentRecordState.timetableBlockedForEnrollment = false;
    if (!student?.class_id || !student?.school_id) return;

    const [
      { data: enrollments, error: enrollmentError },
      { data: timetables, error: timetableError },
    ] = await Promise.all([
      client
        .from("student_enrollments")
        .select("enrollment_status")
        .eq("student_id", studentId)
        .eq("school_id", student.school_id),
      client
        .from("timetables")
        .select(
          "id, status, academic_year_id, created_at, academic_years:academic_year_id(id,year_label,status)",
        )
        .eq("class_id", student.class_id)
        .eq("school_id", student.school_id)
        .eq("status", "active")
        .order("created_at", { ascending: false })
        .limit(10),
    ]);
    if (enrollmentError) throw enrollmentError;

    parentRecordState.timetableBlockedForEnrollment = (enrollments || []).some(
      (enrollment) =>
        ["graduated", "transferred"].includes(
          String(enrollment.enrollment_status || "")
            .trim()
            .toLowerCase(),
        ),
    );
    if (parentRecordState.timetableBlockedForEnrollment) return;

    if (timetableError) throw timetableError;
    let timetable = pickNewestParentTimetable(timetables);
    if (!timetable) {
      const { data: fallbackTimetables, error: latestTimetableError } =
        await client
          .from("timetables")
          .select(
            "id, status, academic_year_id, created_at, academic_years:academic_year_id(id,year_label,status)",
          )
          .eq("class_id", student.class_id)
          .eq("school_id", student.school_id)
          .order("created_at", { ascending: false })
          .limit(10);
      if (latestTimetableError) throw latestTimetableError;
      timetable = pickNewestParentTimetable(fallbackTimetables);
    }
    if (!timetable) return;

    const { data: lessons, error: lessonsError } = await client
      .from("timetable_lessons")
      .select(
        "id, timetable_id, day_of_week, is_break, period_id, subject_id, teacher_id, periods:period_id(id,name,start_time,end_time), subjects:subject_id(name)",
      )
      .eq("timetable_id", timetable.id);
    if (lessonsError) throw lessonsError;

    parentRecordState.timetable = timetable;
    parentRecordState.timetableLessons = lessons || [];

    // Teacher labels can arrive later without keeping the timetable hidden.
    void loadParentTimetableTeachers(client, studentId, student.class_id);
  } else if (parentRecordState.view === "fees") {
    const [feeMetaResult, enrollmentResult] = await Promise.all([
      client
        .from("student_fees")
        .select(
          "school_id, academic_year_id, class_id, term_id, classes(id,name,status), academic_years(id,year_label,status), terms(id,name,status)",
        )
        .eq("student_id", studentId),
      client
        .from("student_enrollments")
        .select(
          "school_id, academic_year_id, class_id, term_id, enrollment_status, schools:school_id(id,school_name), academic_years(id,year_label,status), classes(id,name,status), terms(id,name,status)",
        )
        .eq("student_id", studentId),
    ]);
    if (feeMetaResult.error) throw feeMetaResult.error;
    if (enrollmentResult.error) {
      console.warn(
        "Could not load student enrollments for fee filters:",
        enrollmentResult.error,
      );
    }

    const filterRows = [
      ...(feeMetaResult.data || []),
      ...(enrollmentResult.error ? [] : enrollmentResult.data || []),
    ];
    parentRecordState.feeFilterRows = filterRows;
    parentRecordState.feesInitialized = false;

    await populateSchoolsFromFilterRows(client, filterRows, student);

    buildParentRecordFilters();
    await loadFilteredFeesData(client, studentId);
  } else if (parentRecordState.view === "attendance") {
    const [attendanceMetaResult, enrollmentResult] = await Promise.all([
      client
        .from("attendance_records")
        .select(
          "id,status,created_at,student_id,attendance_id,attendance!inner(id,date,school_id,academic_year_id,term_id,class_id,subject_id,period_id,teacher_id,assessment_id,classes(name,status),assessments(id,name),academic_years(id,year_label,status),terms(id,name,status),subjects(name),periods(name,start_time,end_time),schools:school_id(id,school_name),profiles:teacher_id(full_name,role,teachers(staff_id)))",
        )
        .eq("student_id", studentId)
        .order("created_at", { ascending: false }),
      client
        .from("student_enrollments")
        .select(
          "school_id, academic_year_id, class_id, term_id, enrollment_status, schools:school_id(id,school_name), academic_years(id,year_label,status), classes(id,name,status), terms(id,name,status)",
        )
        .eq("student_id", studentId),
    ]);
    if (attendanceMetaResult.error) throw attendanceMetaResult.error;
    if (enrollmentResult.error) {
      console.warn(
        "Could not load student enrollments for attendance filters:",
        enrollmentResult.error,
      );
    }

    const filterRows = [
      ...(attendanceMetaResult.data || []),
      ...(enrollmentResult.error ? [] : enrollmentResult.data || []),
    ];
    parentRecordState.attendance = attendanceMetaResult.data || [];
    parentRecordState.attendanceFilterRows = filterRows;
    parentRecordState.attendanceInitialized = false;

    await populateSchoolsFromFilterRows(
      client,
      filterRows,
      student,
      (row) => row.attendance?.school_id ?? row.school_id,
      (row) => getOneRelation(row.attendance?.schools ?? row.schools),
    );

    buildParentRecordFilters();
  } else {
    const [gradesMetaResult, enrollmentResult] = await Promise.all([
      client
        .from("grade_records")
        .select(
          `
          grades!inner (
            school_id,
            academic_year_id,
            term_id,
            class_id,
            subject_id,
            assessment_id,
            status,
            classes ( id, name, status ),
            subjects ( id, name ),
            terms ( id, name, status ),
            schools:school_id ( id, school_name ),
            academic_years ( id, year_label, status ),
            assessments ( id, name )
          )
        `,
        )
        .eq("student_id", studentId)
        .eq("grades.status", "submitted"),
      client
        .from("student_enrollments")
        .select(
          "school_id, academic_year_id, class_id, term_id, enrollment_status, schools:school_id(id,school_name), academic_years(id,year_label,status), classes(id,name,status), terms(id,name,status)",
        )
        .eq("student_id", studentId),
    ]);
    if (gradesMetaResult.error) throw gradesMetaResult.error;
    if (enrollmentResult.error) {
      console.warn(
        "Could not load student enrollments for grade filters:",
        enrollmentResult.error,
      );
    }

    const filterRows = [
      ...(gradesMetaResult.data || []),
      ...(enrollmentResult.error ? [] : enrollmentResult.data || []),
    ];
    parentRecordState.gradesFilterRows = filterRows;
    parentRecordState.gradesInitialized = false;

    await populateSchoolsFromFilterRows(
      client,
      filterRows,
      student,
      (row) => row.grades?.school_id ?? row.school_id,
      (row) => getOneRelation(row.grades?.schools ?? row.schools),
    );

    buildParentRecordFilters();
    await loadFilteredGradesData(client, studentId);
  }

  if (!parentRecordState.schools) parentRecordState.schools = new Map();
  if (student?.school_id && student.schools?.school_name) {
    parentRecordState.schools.set(
      String(student.school_id),
      student.schools.school_name,
    );
  }
  for (const row of parentRecordState.attendance || []) {
    const s = row.attendance?.schools;
    if (s?.id && s.school_name) {
      parentRecordState.schools.set(String(s.id), s.school_name);
    }
  }
  for (const row of parentRecordState.grades || []) {
    const s = row.grades?.schools;
    if (s?.id && s.school_name) {
      parentRecordState.schools.set(String(s.id), s.school_name);
    }
  }

  const missingSchoolIds = [
    ...new Set(
      [
        ...(parentRecordState.fees || []).map((row) => row.school_id),
        ...(parentRecordState.payments || []).map((row) => row.school_id),
        ...(parentRecordState.attendance || []).map(
          (row) => row.attendance?.school_id,
        ),
        ...(parentRecordState.grades || []).map((row) => row.grades?.school_id),
      ]
        .filter(Boolean)
        .map(String),
    ),
  ].filter((id) => !parentRecordState.schools.has(id));

  if (missingSchoolIds.length) {
    const { data: schools, error } = await client
      .from("schools")
      .select("id,school_name")
      .in("id", missingSchoolIds);

    if (error) console.error("Could not load parent school labels:", error);
    else {
      for (const s of schools || []) {
        if (s?.id && s.school_name) {
          parentRecordState.schools.set(String(s.id), s.school_name);
        }
      }
    }
  }
}

async function loadParentTimetableTeachers(client, studentId, classId) {
  try {
    const [
      { data: teachers, error: teachersError },
      { data: classTeacherData, error: classTeacherError },
    ] = await Promise.all([
      client.rpc("parent_portal_timetable_teacher_names", {
        p_student_id: studentId,
      }),
      client.rpc("student_timetable_teacher_names", {
        p_class_id: classId,
      }),
    ]);

    if (teachersError) {
      console.warn("Parent timetable teachers unavailable:", teachersError);
    } else {
      parentRecordState.timetableTeachers = new Map(
        (teachers || []).map((teacher) => [
          String(teacher.teacher_id),
          {
            full_name: teacher.full_name,
            staff_id: teacher.staff_id,
            is_class_teacher:
              teacher.is_class_teacher === true ||
              String(teacher.is_class_teacher).toLowerCase() === "true",
          },
        ]),
      );
    }

    if (classTeacherError) {
      console.warn(
        "Parent class teacher lookup unavailable:",
        classTeacherError,
      );
    } else {
      for (const teacher of classTeacherData || []) {
        const teacherId = String(teacher.teacher_id);
        const existing = parentRecordState.timetableTeachers.get(teacherId);
        parentRecordState.timetableTeachers.set(teacherId, {
          full_name: existing?.full_name || teacher.full_name,
          staff_id: existing?.staff_id,
          is_class_teacher:
            teacher.is_class_teacher === true ||
            String(teacher.is_class_teacher).toLowerCase() === "true",
        });
      }
    }

    if (parentRecordState.view === "timetable") renderParentRecords();
  } catch (error) {
    console.warn("Parent timetable teacher details unavailable:", error);
  }
}

function buildParentSchoolMap(schools) {
  return new Map(
    (schools || [])
      .filter((s) => s?.id && s.school_name)
      .map((s) => [String(s.id), s.school_name]),
  );
}

async function populateSchoolsFromFilterRows(
  client,
  filterRows,
  student,
  getSchoolId = (row) => row.school_id,
  getSchoolObj = (row) => getOneRelation(row.schools),
) {
  if (!parentRecordState.schools) parentRecordState.schools = new Map();
  if (student?.school_id && student.schools?.school_name) {
    parentRecordState.schools.set(
      String(student.school_id),
      student.schools.school_name,
    );
  }
  for (const row of filterRows || []) {
    const s = getSchoolObj(row);
    if (s?.id && s.school_name) {
      parentRecordState.schools.set(String(s.id), s.school_name);
    }
  }
  const missingSchoolIds = [
    ...new Set((filterRows || []).map(getSchoolId).filter(Boolean).map(String)),
  ].filter((id) => !parentRecordState.schools.has(id));

  if (missingSchoolIds.length) {
    const { data: schools, error: schoolsError } = await client
      .from("schools")
      .select("id,school_name")
      .in("id", missingSchoolIds);
    if (schoolsError) {
      console.error("Could not load parent school labels:", schoolsError);
    } else {
      for (const s of schools || []) {
        if (s?.id && s.school_name) {
          parentRecordState.schools.set(String(s.id), s.school_name);
        }
      }
    }
  }
}

function setRecordStudentPhoto(shell, photoUrl, name) {
  if (!shell) return;
  const image = shell.querySelector("img");
  const initials = shell.querySelector(".parent-student-avatar-initials");
  const firstLetters = String(name || "Student")
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
  if (initials) initials.textContent = firstLetters || "S";
  if (!image) return;
  image.alt = `${name || "Student"} photo`;
  image.hidden = true;
  image.removeAttribute("src");
  if (photoUrl) {
    try {
      const parsedPhotoUrl = new URL(photoUrl, window.location.href);
      if (["https:", "http:"].includes(parsedPhotoUrl.protocol)) {
        image.src = parsedPhotoUrl.href;
        image.hidden = false;
      }
    } catch {}
  }
  image.onerror = () => {
    image.onerror = null;
    image.hidden = true;
    image.removeAttribute("src");
  };
}

function getParentRecordContext(row, type) {
  const currentSchoolName = parentRecordState.student?.schools?.school_name;
  const currentSchoolId = parentRecordState.student?.school_id
    ? String(parentRecordState.student.school_id)
    : null;

  const resolveSchool = (schoolId, nestedSchool) => {
    if (nestedSchool?.school_name) return nestedSchool.school_name;
    const key = schoolId ? String(schoolId) : null;
    if (key && parentRecordState.schools.has(key)) {
      return parentRecordState.schools.get(key);
    }
    if (!key || key === currentSchoolId) {
      return currentSchoolName || undefined;
    }
    return undefined;
  };

  if (type === "fees")
    return {
      schoolId: row.school_id,
      yearId: row.academic_year_id,
      classId: row.class_id,
      termId: row.term_id,
      schoolName: resolveSchool(row.school_id),
      yearName: row.academic_years?.year_label,
      className: row.classes?.name,
      termName: row.terms?.name,
    };
  if (type === "attendance") {
    const item = row.attendance || {};
    return {
      schoolId: item.school_id,
      yearId: item.academic_year_id,
      classId: item.class_id,
      termId: item.term_id,
      schoolName: resolveSchool(item.school_id, item.schools),
      yearName: item.academic_years?.year_label,
      className: item.classes?.name,
      termName: item.terms?.name,
      periodId: item.assessment_id
        ? getAssessmentPeriodKey(
            item.assessments?.name || String(item.assessment_id),
          )
        : "",
      periodName: item.assessments?.name
        ? getAssessmentPeriodLabel(item.assessments.name)
        : "",
      subjectId: item.subject_id,
      subjectName: item.subjects?.name,
    };
  }
  const item = row.grades || {};
  return {
    schoolId: item.school_id,
    yearId: item.academic_year_id,
    classId: item.class_id,
    termId: item.term_id,
    schoolName: resolveSchool(item.school_id, item.schools),
    yearName: item.academic_years?.year_label,
    className: item.classes?.name,
    termName: item.terms?.name,
    periodId: item.assessment_id
      ? getAssessmentPeriodKey(
          item.assessments?.name || String(item.assessment_id),
        )
      : "",
    periodName: item.assessments?.name
      ? getAssessmentPeriodLabel(item.assessments.name)
      : "",
    subjectId: item.subject_id,
    subjectName: item.subjects?.name,
  };
}

function buildParentRecordFilters() {
  const type = parentRecordState.view;
  const schoolField = document.getElementById("recordSchoolFilterField");
  const yearField = document.getElementById("recordYearFilterField");
  const classField = document.getElementById("recordClassFilterField");
  const termField = document.getElementById("recordTermFilterField");
  const periodFilterField = document.getElementById("recordPeriodFilterField");
  const subjectFilterField = document.getElementById(
    "recordSubjectFilterField",
  );
  const dayFilterField = document.getElementById("recordDayFilterField");

  if (type === "timetable") {
    if (schoolField) schoolField.hidden = true;
    if (yearField) yearField.hidden = true;
    if (classField) classField.hidden = true;
    if (termField) termField.hidden = true;
    if (periodFilterField) periodFilterField.hidden = true;
    if (subjectFilterField) subjectFilterField.hidden = true;
    if (dayFilterField) dayFilterField.hidden = false;

    const daySelect = document.getElementById("recordDayFilter");
    if (daySelect) {
      const selected = daySelect.value;
      const days = [
        "Monday",
        "Tuesday",
        "Wednesday",
        "Thursday",
        "Friday",
        "Saturday",
        "Sunday",
      ];
      const normalizedDay = (value) =>
        String(value || "")
          .trim()
          .toLowerCase();
      const dayRank = (value) => {
        const index = days.findIndex(
          (day) => day.toLowerCase() === normalizedDay(value),
        );
        return index < 0 ? days.length : index;
      };

      const daysByKey = new Map();
      (parentRecordState.timetableLessons || [])
        .map((lesson) => String(lesson.day_of_week || "").trim())
        .filter(Boolean)
        .forEach((day) => {
          const key = normalizedDay(day);
          if (!daysByKey.has(key)) {
            daysByKey.set(
              key,
              days.find((knownDay) => normalizedDay(knownDay) === key) || day,
            );
          }
        });
      const uniqueDays = [...daysByKey.values()].sort(
        (a, b) => dayRank(a) - dayRank(b),
      );

      daySelect.replaceChildren(new Option("All days", ""));
      uniqueDays.forEach((day) => {
        daySelect.add(new Option(day, normalizedDay(day)));
      });
      daySelect.value = normalizedDay(selected);
    }
    return;
  }

  if (dayFilterField) dayFilterField.hidden = true;
  if (schoolField) schoolField.hidden = false;
  if (yearField) yearField.hidden = false;
  if (classField) classField.hidden = false;
  if (termField) termField.hidden = false;
  if (periodFilterField)
    periodFilterField.hidden = !["grades", "attendance"].includes(type);
  if (subjectFilterField) subjectFilterField.hidden = type === "fees";

  if (type === "fees" || type === "attendance" || type === "grades") {
    buildCascadingActiveFilters(type);
    return;
  }

  const rows =
    type === "attendance"
      ? parentRecordState.attendance
      : parentRecordState.grades;
  const context = rows.map((row) => getParentRecordContext(row, type));
  const filterSets = [
    ["recordSchoolFilter", "schoolId", "schoolName", "All schools"],
    ["recordYearFilter", "yearId", "yearName", "All years"],
    ["recordClassFilter", "classId", "className", "All classes"],
  ];
  if (type === "grades" || type === "attendance") {
    filterSets.push([
      "recordPeriodFilter",
      "periodId",
      "periodName",
      "All assessment",
    ]);
  }
  if (type === "grades" || type === "attendance")
    filterSets.push([
      "recordSubjectFilter",
      "subjectId",
      "subjectName",
      "All subjects",
    ]);
  const termSelect = document.getElementById("recordTermFilter");
  if (termSelect) {
    termSelect.innerHTML = `
      <option value="">All semesters</option>
      <option value="1">1st Semester</option>
      <option value="2">2nd Semester</option>`;
  }
  filterSets.forEach(([selectId, idKey, labelKey, defaultLabel]) => {
    const select = document.getElementById(selectId);
    if (!select) return;
    const selected = select.value;
    const options = new Map();
    context.forEach((row) => {
      const periodNumber =
        idKey === "periodId" ? getAssessmentPeriodNumber(row[labelKey]) : null;
      if (
        !row[idKey] ||
        (idKey === "periodId" &&
          periodNumber !== null &&
          (periodNumber < 1 || periodNumber > 6))
      )
        return;

      const label =
        (idKey === "periodId"
          ? getAssessmentPeriodLabel(row[labelKey])
          : row[labelKey]) ||
        (idKey === "schoolId"
          ? `School ${String(row[idKey]).slice(0, 8)}`
          : "Record");
      const key = normalizeParentRecordFilterValue(label);
      if (!options.has(key)) options.set(key, { label, ids: new Set() });
      options.get(key).ids.add(String(row[idKey]));
    });
    select.replaceChildren(new Option(defaultLabel, ""));
    [...options.entries()]
      .sort((a, b) => {
        if (idKey === "periodId") {
          const numberA = getAssessmentPeriodNumber(a[1].label);
          const numberB = getAssessmentPeriodNumber(b[1].label);
          if (numberA !== null && numberB !== null) return numberA - numberB;
          if (numberA !== null) return -1;
          if (numberB !== null) return 1;
        }
        return a[1].label.localeCompare(b[1].label, undefined, {
          sensitivity: "base",
        });
      })
      .slice(0, idKey === "periodId" ? 6 : undefined)
      .forEach(([key, option]) =>
        select.add(new Option(option.label, JSON.stringify([...option.ids]))),
      );
    if ([...select.options].some((option) => option.value === selected)) {
      select.value = selected;
    }
  });
}

function getCascadingFilterContexts(type) {
  const sourceRows =
    type === "attendance"
      ? parentRecordState.attendanceFilterRows
      : type === "grades"
        ? parentRecordState.gradesFilterRows
        : parentRecordState.feeFilterRows;

  return (sourceRows || []).map((row) => {
    const base =
      type === "attendance" && row.attendance
        ? row.attendance
        : type === "grades" && row.grades
          ? row.grades
          : row;
    const academicYear = getOneRelation(base.academic_years);
    const cls = getOneRelation(base.classes);
    const term = getOneRelation(base.terms);
    const subject = getOneRelation(base.subjects);
    const assessment = getOneRelation(base.assessments);
    const ctx =
      type === "attendance" && row.attendance
        ? getParentRecordContext(row, "attendance")
        : type === "grades" && row.grades
          ? getParentRecordContext(row, "grades")
          : getParentRecordContext(base, "fees");
    return {
      ...ctx,
      yearName: academicYear?.year_label || ctx.yearName,
      className: cls?.name || ctx.className,
      termName: term?.name || ctx.termName,
      subjectId: base.subject_id || ctx.subjectId,
      subjectName: subject?.name || ctx.subjectName,
      rawAssessmentId: base.assessment_id || null,
      periodId: base.assessment_id
        ? getAssessmentPeriodKey(assessment?.name || String(base.assessment_id))
        : ctx.periodId || "",
      periodName: assessment?.name
        ? getAssessmentPeriodLabel(assessment.name)
        : ctx.periodName || "",
      yearActive:
        String(academicYear?.status || "")
          .trim()
          .toLowerCase() === "active",
      classActive:
        String(cls?.status || "")
          .trim()
          .toLowerCase() === "active",
      termActive:
        String(term?.status || "")
          .trim()
          .toLowerCase() === "active",
    };
  });
}

function populateFeesSelect({
  selectId,
  contexts,
  idKey,
  labelKey,
  activeKey,
  emptyLabel,
  includeAll = false,
  allLabel = "All",
  descending = false,
  preferredId = null,
  preserveSelection = false,
}) {
  const select = document.getElementById(selectId);
  if (!select) return [];
  const previousValue = select.value;
  const options = new Map();

  contexts.forEach((ctx) => {
    const id = ctx[idKey];
    if (!id) return;
    const label =
      ctx[labelKey] ||
      (idKey === "schoolId" ? `School ${String(id).slice(0, 8)}` : "Record");
    const key = normalizeParentRecordFilterValue(label);
    if (!options.has(key)) {
      options.set(key, { label, ids: new Set(), isActive: false });
    }
    const entry = options.get(key);
    entry.ids.add(String(id));
    if (activeKey && ctx[activeKey]) {
      entry.isActive = true;
    }
  });

  const sorted = [...options.values()].sort((a, b) => {
    if (descending) {
      if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
      return b.label.localeCompare(a.label, undefined, {
        numeric: true,
        sensitivity: "base",
      });
    }
    return a.label.localeCompare(b.label, undefined, {
      numeric: true,
      sensitivity: "base",
    });
  });

  if (!sorted.length) {
    if (includeAll) {
      select.replaceChildren(new Option(allLabel, ""));
    } else {
      const emptyOption = new Option(emptyLabel, "");
      emptyOption.disabled = true;
      select.replaceChildren(emptyOption);
    }
    return [];
  }

  select.replaceChildren(...(includeAll ? [new Option(allLabel, "")] : []));
  sorted.forEach((option) => {
    select.add(new Option(option.label, JSON.stringify([...option.ids])));
  });

  if (
    preserveSelection &&
    [...select.options].some((opt) => opt.value === previousValue)
  ) {
    select.value = previousValue;
  } else {
    const preferredKey = preferredId ? String(preferredId) : null;
    const preferredOption =
      (preferredKey && sorted.find((opt) => opt.ids.has(preferredKey))) ||
      sorted.find((opt) => opt.isActive) ||
      sorted[0];
    if (preferredOption) {
      select.value = JSON.stringify([...preferredOption.ids]);
    }
  }

  return parseParentRecordFilterIds(select.value);
}

function populateOptionalAllSelect({
  selectId,
  contexts,
  idKey,
  labelKey,
  defaultLabel,
  preserveSelection = false,
}) {
  const select = document.getElementById(selectId);
  if (!select) return;
  const previousValue = select.value;
  const options = new Map();

  contexts.forEach((row) => {
    const periodNumber =
      idKey === "periodId" ? getAssessmentPeriodNumber(row[labelKey]) : null;
    if (
      !row[idKey] ||
      (idKey === "periodId" &&
        periodNumber !== null &&
        (periodNumber < 1 || periodNumber > 6))
    ) {
      return;
    }

    const label =
      (idKey === "periodId"
        ? getAssessmentPeriodLabel(row[labelKey])
        : row[labelKey]) || "Record";
    const key = normalizeParentRecordFilterValue(label);
    if (!options.has(key)) options.set(key, { label, ids: new Set() });
    options.get(key).ids.add(String(row[idKey]));
  });

  select.replaceChildren(new Option(defaultLabel, ""));
  [...options.entries()]
    .sort((a, b) => {
      if (idKey === "periodId") {
        const numberA = getAssessmentPeriodNumber(a[1].label);
        const numberB = getAssessmentPeriodNumber(b[1].label);
        if (numberA !== null && numberB !== null) return numberA - numberB;
        if (numberA !== null) return -1;
        if (numberB !== null) return 1;
      }
      return a[1].label.localeCompare(b[1].label, undefined, {
        sensitivity: "base",
      });
    })
    .slice(0, idKey === "periodId" ? 6 : undefined)
    .forEach(([, option]) =>
      select.add(new Option(option.label, JSON.stringify([...option.ids]))),
    );

  if (
    preserveSelection &&
    previousValue &&
    [...select.options].some((option) => option.value === previousValue)
  ) {
    select.value = previousValue;
  } else {
    select.value = "";
  }
}

function buildFeesFilters(changedSelectId = null) {
  return buildCascadingActiveFilters("fees", changedSelectId);
}

function buildCascadingActiveFilters(type, changedSelectId = null) {
  const allContexts = getCascadingFilterContexts(type);
  const student = parentRecordState.student;
  const initialized =
    type === "attendance"
      ? parentRecordState.attendanceInitialized
      : type === "grades"
        ? parentRecordState.gradesInitialized
        : parentRecordState.feesInitialized;

  const selectedSchoolIds = populateFeesSelect({
    selectId: "recordSchoolFilter",
    contexts: allContexts,
    idKey: "schoolId",
    labelKey: "schoolName",
    emptyLabel: "No schools",
    preferredId: student?.school_id,
    preserveSelection: initialized,
  });

  const schoolContexts = selectedSchoolIds.length
    ? allContexts.filter((ctx) =>
        selectedSchoolIds.includes(String(ctx.schoolId || "")),
      )
    : allContexts;

  const selectedYearIds = populateFeesSelect({
    selectId: "recordYearFilter",
    contexts: schoolContexts,
    idKey: "yearId",
    labelKey: "yearName",
    activeKey: "yearActive",
    emptyLabel: "No academic years",
    descending: true,
    preserveSelection: initialized && changedSelectId !== "recordSchoolFilter",
  });

  const yearMatched = selectedYearIds.length
    ? schoolContexts.filter((ctx) =>
        selectedYearIds.includes(String(ctx.yearId || "")),
      )
    : schoolContexts;
  const classPool = yearMatched.length ? yearMatched : schoolContexts;

  const selectedClassIds = populateFeesSelect({
    selectId: "recordClassFilter",
    contexts: classPool,
    idKey: "classId",
    labelKey: "className",
    activeKey: "classActive",
    emptyLabel: "No classes",
    descending: true,
    preferredId: student?.class_id,
    preserveSelection:
      initialized &&
      !["recordSchoolFilter", "recordYearFilter"].includes(changedSelectId),
  });

  const classMatched = selectedClassIds.length
    ? classPool.filter((ctx) =>
        selectedClassIds.includes(String(ctx.classId || "")),
      )
    : classPool;
  const termPool = classMatched.length ? classMatched : classPool;

  const selectedTermIds = populateFeesSelect({
    selectId: "recordTermFilter",
    contexts: termPool,
    idKey: "termId",
    labelKey: "termName",
    activeKey: "termActive",
    emptyLabel: "No semesters",
    includeAll: type === "attendance" || type === "grades",
    allLabel: "All semesters",
    descending: true,
    preserveSelection:
      initialized &&
      !["recordSchoolFilter", "recordYearFilter", "recordClassFilter"].includes(
        changedSelectId,
      ),
  });

  if (type === "attendance" || type === "grades") {
    const termMatched = selectedTermIds.length
      ? termPool.filter((ctx) =>
          selectedTermIds.includes(String(ctx.termId || "")),
        )
      : termPool;
    const optionalPool = termMatched.length ? termMatched : termPool;
    const preserveOptional =
      initialized &&
      ![
        "recordSchoolFilter",
        "recordYearFilter",
        "recordClassFilter",
        "recordTermFilter",
      ].includes(changedSelectId);

    populateOptionalAllSelect({
      selectId: "recordPeriodFilter",
      contexts: optionalPool,
      idKey: "periodId",
      labelKey: "periodName",
      defaultLabel: "All assessment",
      preserveSelection: preserveOptional,
    });
    populateOptionalAllSelect({
      selectId: "recordSubjectFilter",
      contexts: optionalPool,
      idKey: "subjectId",
      labelKey: "subjectName",
      defaultLabel: "All subjects",
      preserveSelection: preserveOptional,
    });
    if (type === "attendance") {
      parentRecordState.attendanceInitialized = true;
    } else {
      parentRecordState.gradesInitialized = true;
    }
  } else {
    parentRecordState.feesInitialized = true;
  }
}

function applySupabaseIdFilter(query, column, ids) {
  if (!ids || !ids.length) return query;
  return ids.length === 1 ? query.eq(column, ids[0]) : query.in(column, ids);
}

async function loadFilteredFeesData(client, studentId) {
  const token = ++parentRecordState.feesLoadToken;
  const schoolIds = parseParentRecordFilterIds(
    document.getElementById("recordSchoolFilter")?.value,
  );
  const yearIds = parseParentRecordFilterIds(
    document.getElementById("recordYearFilter")?.value,
  );
  const classIds = parseParentRecordFilterIds(
    document.getElementById("recordClassFilter")?.value,
  );
  const termIds = parseParentRecordFilterIds(
    document.getElementById("recordTermFilter")?.value,
  );

  if (
    !parentRecordState.feeFilterRows.length ||
    (!schoolIds.length &&
      !yearIds.length &&
      !classIds.length &&
      !termIds.length)
  ) {
    parentRecordState.fees = [];
    parentRecordState.payments = [];
    return;
  }

  let feeQuery = client
    .from("student_fees")
    .select(
      "id, student_id, school_id, total_fees, total_paid, balance, currency_code, status, fee_breakdown, created_at, class_id, academic_year_id, term_id, classes(id,name), academic_years(id,year_label), terms(id,name)",
    )
    .eq("student_id", studentId)
    .order("created_at", { ascending: false });

  feeQuery = applySupabaseIdFilter(feeQuery, "school_id", schoolIds);
  feeQuery = applySupabaseIdFilter(feeQuery, "academic_year_id", yearIds);
  feeQuery = applySupabaseIdFilter(feeQuery, "class_id", classIds);
  feeQuery = applySupabaseIdFilter(feeQuery, "term_id", termIds);

  const feeResult = await feeQuery;
  if (feeResult.error) throw feeResult.error;
  if (token !== parentRecordState.feesLoadToken) return;

  const fees = feeResult.data || [];
  let payments = [];
  if (fees.length) {
    const paymentResult = await client
      .from("payment_transactions")
      .select(
        `id, student_id, school_id, amount, payment_method, reference_number, notes, payment_date, is_historical, created_at, student_fee_id,
          payment_allocations (
            id,
            item_name,
            amount,
            fee_item_id
          )`,
      )
      .eq("student_id", studentId)
      .in(
        "student_fee_id",
        fees.map((fee) => fee.id),
      )
      .order("created_at", { ascending: false });
    if (paymentResult.error) throw paymentResult.error;
    if (token !== parentRecordState.feesLoadToken) return;
    payments = (paymentResult.data || []).sort(compareParentPayments);
  }

  parentRecordState.fees = fees;
  parentRecordState.payments = payments;
}

async function loadFilteredAttendanceData(client, studentId) {
  const token = ++parentRecordState.attendanceLoadToken;
  const schoolIds = parseParentRecordFilterIds(
    document.getElementById("recordSchoolFilter")?.value,
  );
  const yearIds = parseParentRecordFilterIds(
    document.getElementById("recordYearFilter")?.value,
  );
  const classIds = parseParentRecordFilterIds(
    document.getElementById("recordClassFilter")?.value,
  );
  const termIds = parseParentRecordFilterIds(
    document.getElementById("recordTermFilter")?.value,
  );
  const periodIds = parseParentRecordFilterIds(
    document.getElementById("recordPeriodFilter")?.value,
  );
  const subjectIds = parseParentRecordFilterIds(
    document.getElementById("recordSubjectFilter")?.value,
  );

  if (
    !parentRecordState.attendanceFilterRows.length ||
    (!schoolIds.length &&
      !yearIds.length &&
      !classIds.length &&
      !termIds.length)
  ) {
    parentRecordState.attendance = [];
    return;
  }

  let attendanceQuery = client
    .from("attendance_records")
    .select(
      "id, status, created_at, student_id, attendance_id, attendance!inner(id,date,school_id,academic_year_id,term_id,class_id,subject_id,period_id,teacher_id,created_by, assessment_id,classes(name),assessments(id,name),academic_years(id,year_label),terms(id,name),subjects(name),periods(name, start_time, end_time),schools:school_id(id,school_name),profiles:teacher_id(full_name,role,teachers(staff_id)))",
    )
    .eq("student_id", studentId)
    .order("created_at", { ascending: false });

  attendanceQuery = applySupabaseIdFilter(
    attendanceQuery,
    "attendance.school_id",
    schoolIds,
  );
  attendanceQuery = applySupabaseIdFilter(
    attendanceQuery,
    "attendance.academic_year_id",
    yearIds,
  );
  attendanceQuery = applySupabaseIdFilter(
    attendanceQuery,
    "attendance.class_id",
    classIds,
  );
  attendanceQuery = applySupabaseIdFilter(
    attendanceQuery,
    "attendance.term_id",
    termIds,
  );
  attendanceQuery = applySupabaseIdFilter(
    attendanceQuery,
    "attendance.subject_id",
    subjectIds,
  );

  if (periodIds.length) {
    const assessmentIds = [
      ...new Set(
        getCascadingFilterContexts("attendance")
          .filter(
            (ctx) =>
              ctx.rawAssessmentId && periodIds.includes(String(ctx.periodId)),
          )
          .map((ctx) => String(ctx.rawAssessmentId)),
      ),
    ];
    if (assessmentIds.length) {
      attendanceQuery = applySupabaseIdFilter(
        attendanceQuery,
        "attendance.assessment_id",
        assessmentIds,
      );
    }
  }

  const result = await attendanceQuery;
  if (result.error) throw result.error;
  if (token !== parentRecordState.attendanceLoadToken) return;
  parentRecordState.attendance = result.data || [];
  const authorIds = [
    ...new Set(
      parentRecordState.attendance
        .map((row) => row.attendance?.created_by)
        .filter(Boolean)
        .map(String),
    ),
  ];
  parentRecordState.attendanceAuthors = new Map();
  if (authorIds.length) {
    const { data, error } = await client
      .from("profiles")
      .select("id,full_name,role")
      .in("id", authorIds);
    if (token !== parentRecordState.attendanceLoadToken) return;
    if (error) console.warn("Could not load attendance recorders:", error);
    else
      for (const profile of data || [])
        parentRecordState.attendanceAuthors.set(String(profile.id), profile);
  }
}

async function loadFilteredGradesData(client, studentId) {
  const token = ++parentRecordState.gradesLoadToken;
  const schoolIds = parseParentRecordFilterIds(
    document.getElementById("recordSchoolFilter")?.value,
  );
  const yearIds = parseParentRecordFilterIds(
    document.getElementById("recordYearFilter")?.value,
  );
  const classIds = parseParentRecordFilterIds(
    document.getElementById("recordClassFilter")?.value,
  );
  const termIds = parseParentRecordFilterIds(
    document.getElementById("recordTermFilter")?.value,
  );
  const periodIds = parseParentRecordFilterIds(
    document.getElementById("recordPeriodFilter")?.value,
  );
  const subjectIds = parseParentRecordFilterIds(
    document.getElementById("recordSubjectFilter")?.value,
  );

  if (
    !parentRecordState.gradesFilterRows.length ||
    (!schoolIds.length &&
      !yearIds.length &&
      !classIds.length &&
      !termIds.length)
  ) {
    parentRecordState.grades = [];
    parentRecordState.gradeCreators = new Map();
    return;
  }

  let gradesQuery = client
    .from("grade_records")
    .select(
      `
        id,
        student_id,
        score,
        remarks,
        created_at,
        grades!inner (
          id,
          status,
          school_id,
          academic_year_id,
          term_id,
          class_id,
          subject_id,
          assessment_id,
          date_recorded,
          created_by,
          classes ( id, name ),
          subjects ( id, name ),
          terms ( id, name ), schools:school_id ( id, school_name ),
          academic_years ( id, year_label ),
          assessments ( id, name, maximum_marks ),
          assessment_categories ( id, name, marks )
        )
      `,
    )
    .eq("student_id", studentId)
    .eq("grades.status", "submitted")
    .order("created_at", { ascending: false });

  gradesQuery = applySupabaseIdFilter(
    gradesQuery,
    "grades.school_id",
    schoolIds,
  );
  gradesQuery = applySupabaseIdFilter(
    gradesQuery,
    "grades.academic_year_id",
    yearIds,
  );
  gradesQuery = applySupabaseIdFilter(gradesQuery, "grades.class_id", classIds);
  gradesQuery = applySupabaseIdFilter(gradesQuery, "grades.term_id", termIds);
  gradesQuery = applySupabaseIdFilter(
    gradesQuery,
    "grades.subject_id",
    subjectIds,
  );

  if (periodIds.length) {
    const assessmentIds = [
      ...new Set(
        getCascadingFilterContexts("grades")
          .filter(
            (ctx) =>
              ctx.rawAssessmentId && periodIds.includes(String(ctx.periodId)),
          )
          .map((ctx) => String(ctx.rawAssessmentId)),
      ),
    ];
    if (assessmentIds.length) {
      gradesQuery = applySupabaseIdFilter(
        gradesQuery,
        "grades.assessment_id",
        assessmentIds,
      );
    }
  }

  const result = await gradesQuery;
  if (result.error) throw result.error;
  if (token !== parentRecordState.gradesLoadToken) return;

  const grades = result.data || [];
  parentRecordState.grades = grades;

  const creatorIds = [
    ...new Set(
      grades
        .map((row) => row.grades?.created_by)
        .filter(Boolean)
        .map((id) => String(id)),
    ),
  ];

  parentRecordState.gradeCreators = new Map();
  if (creatorIds.length) {
    const { data: creators, error: creatorsError } = await client
      .from("profiles")
      .select("id, full_name, role, teachers(staff_id)")
      .in("id", creatorIds);
    if (token !== parentRecordState.gradesLoadToken) return;
    if (creatorsError) {
      console.error("Could not load grade creators:", creatorsError);
    } else {
      for (const p of creators || []) {
        if (p?.id) parentRecordState.gradeCreators.set(String(p.id), p);
      }
    }
  }
}

async function handleCascadingFilterChange(client, studentId, changedSelectId) {
  const type = parentRecordState.view;
  buildCascadingActiveFilters(type, changedSelectId);
  if (type === "attendance") {
    renderParentRecords();
    return;
  }
  const content = document.getElementById("parentRecordsContent");
  if (content) {
    content.setAttribute("aria-busy", "true");
    content.innerHTML =
      type === "grades"
        ? '<p class="parent-state">Loading grades…</p>'
        : '<p class="parent-state">Loading fees &amp; payments…</p>';
  }
  try {
    if (type === "grades") {
      await loadFilteredGradesData(client, studentId);
    } else {
      await loadFilteredFeesData(client, studentId);
    }
    renderParentRecords();
  } catch (error) {
    console.error(`Failed to load filtered ${type}:`, error);
    if (content) {
      content.setAttribute("aria-busy", "false");
      content.innerHTML = `<p class="parent-empty parent-error">Unable to load ${type === "attendance" ? "attendance" : type === "grades" ? "grades" : "fees"} for the selected filters. Please try again.</p>`;
    }
  }
}

function renderParentRecords() {
  const type = parentRecordState.view;
  const content = document.getElementById("parentRecordsContent");
  if (type === "timetable") {
    content.setAttribute("aria-busy", "false");
    content.innerHTML = renderParentTimetable();
    return;
  }
  const rows =
    type === "fees"
      ? parentRecordState.fees
      : type === "attendance"
        ? parentRecordState.attendance
        : parentRecordState.grades;
  const filters = {
    schoolId: parseParentRecordFilterIds(
      document.getElementById("recordSchoolFilter").value,
    ),
    yearId: parseParentRecordFilterIds(
      document.getElementById("recordYearFilter").value,
    ),
    classId: parseParentRecordFilterIds(
      document.getElementById("recordClassFilter").value,
    ),
    ...(type === "fees" || type === "attendance" || type === "grades"
      ? {
          termId: parseParentRecordFilterIds(
            document.getElementById("recordTermFilter").value,
          ),
        }
      : {
          semesterNumber: Number(
            document.getElementById("recordTermFilter").value || 0,
          ),
        }),
    periodId:
      type === "grades" || type === "attendance"
        ? parseParentRecordFilterIds(
            document.getElementById("recordPeriodFilter").value,
          )
        : "",
    subjectId:
      type !== "fees"
        ? parseParentRecordFilterIds(
            document.getElementById("recordSubjectFilter").value,
          )
        : "",
  };
  const visible = rows.filter((row) => {
    const ctx = getParentRecordContext(row, type);
    return matchesParentRecordFilters(ctx, filters);
  });
  content.setAttribute("aria-busy", "false");
  if (!visible.length) {
    const hasAny =
      rows.length > 0 ||
      (type === "fees" && parentRecordState.feeFilterRows.length > 0) ||
      (type === "attendance" &&
        parentRecordState.attendanceFilterRows.length > 0) ||
      (type === "grades" && parentRecordState.gradesFilterRows.length > 0);
    content.innerHTML = `<p class="parent-empty">${hasAny ? "No records match these filters." : `No ${type === "fees" ? "fee or payment" : type} records are available for this student.`}</p>`;
    return;
  }
  if (type === "fees") content.innerHTML = renderFeesAndPayments(visible);
  else if (type === "attendance") content.innerHTML = renderAttendance(visible);
  else content.innerHTML = renderGrades(visible);
}

function renderParentTimetable() {
  const {
    timetable,
    timetableLessons,
    timetableBlockedForEnrollment,
    student,
  } = parentRecordState;
  if (timetableBlockedForEnrollment) {
    return '<p class="parent-empty">This student’s timetable is unavailable because their enrollment at this school is marked graduated or transferred.</p>';
  }
  if (!student?.class_id) {
    return '<p class="parent-empty">This student is not currently assigned to a class.</p>';
  }
  if (!timetable) {
    return '<p class="parent-empty">There is no active timetable for this student’s class yet.</p>';
  }
  if (!timetableLessons.length) {
    return '<p class="parent-empty">The active class timetable has no lessons yet.</p>';
  }

  const days = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];
  const normalizedDay = (value) =>
    String(value || "")
      .trim()
      .toLowerCase();
  const scheduledLessons = timetableLessons.filter(
    (lesson) => lesson.period_id && lesson.periods?.id,
  );
  const periodsById = new Map();
  scheduledLessons.forEach((lesson) => {
    if (!periodsById.has(lesson.periods.id)) {
      periodsById.set(lesson.periods.id, lesson.periods);
    }
  });
  const periods = [...periodsById.values()].sort((a, b) =>
    String(a.start_time || "").localeCompare(String(b.start_time || "")),
  );
  const selectedDay = document.getElementById("recordDayFilter")?.value;
  const visibleDays = selectedDay
    ? days.filter((day) => normalizedDay(day) === normalizedDay(selectedDay))
    : days;

  const className = student.classes?.name || "Student’s class";
  const yearLabel = timetable.academic_years?.year_label;
  const classTeacher = [...parentRecordState.timetableTeachers.values()].find(
    (teacher) => teacher.is_class_teacher,
  );
  const classTeacherSummary = classTeacher?.full_name
    ? `<span class="parent-timetable-class-teacher"><i class="fa-solid fa-user-tie" aria-hidden="true"></i><span>Class teacher / sponsor</span><strong>${parentEscape(classTeacher.full_name)}</strong></span>`
    : "";
  const summary = `<div class="parent-timetable-summary"><strong>${parentEscape(className)}</strong>${yearLabel ? ` · ${parentEscape(yearLabel)}` : ""}${classTeacherSummary}</div>`;

  if (!scheduledLessons.length || !periods.length) {
    return `${summary}<p class="parent-empty">The active timetable has no lessons assigned to a period yet.</p>`;
  }
  if (!visibleDays.length) {
    return `${summary}<p class="parent-empty">No lessons scheduled for ${parentEscape(selectedDay)}.</p>`;
  }

  const rows = periods
    .map((period) => {
      const periodLessons = scheduledLessons.filter(
        (lesson) => lesson.period_id === period.id,
      );
      const breakLesson = periodLessons.find(
        (lesson) =>
          lesson.is_break === true ||
          lesson.is_break === "true" ||
          normalizedDay(lesson.day_of_week) === "all",
      );
      const isBreak =
        Boolean(breakLesson) ||
        String(period.period_type || period.type || "").toLowerCase() ===
          "break" ||
        String(period.name || "")
          .toLowerCase()
          .includes("break");
      const time =
        [period.start_time, period.end_time]
          .filter(Boolean)
          .map((value) => parentEscape(String(value).slice(0, 5)))
          .join(" – ") || "-";

      if (isBreak) {
        return `<tr class="break-row"><td><strong>${time}</strong></td><td colspan="${visibleDays.length}" class="parent-timetable-break">${parentEscape(breakLesson?.subjects?.name || period.name || "Break")}</td></tr>`;
      }

      const cells = visibleDays
        .map((day) => {
          const lesson = periodLessons.find(
            (item) => normalizedDay(item.day_of_week) === normalizedDay(day),
          );
          if (!lesson) return '<td class="table-muted">—</td>';

          let teacherCell = '<span class="table-muted">—</span>';
          if (lesson.teacher_id) {
            const teacher = parentRecordState.timetableTeachers.get(
              String(lesson.teacher_id),
            );
            if (teacher?.full_name) {
              const meta = teacher.staff_id
                ? `<small>${parentEscape(teacher.staff_id)}</small>`
                : "";
              teacherCell = `<span class="parent-record-author"><strong>${parentEscape(teacher.full_name)}</strong>${meta}</span>`;
            } else {
              teacherCell = '<span class="table-muted">Assigned</span>';
            }
          }

          const subject = lesson.subjects?.name || "Subject to be announced";
          return `<td><strong>${parentEscape(subject)}</strong><br>${teacherCell}</td>`;
        })
        .join("");

      return `<tr><td><strong>${time}</strong></td>${cells}</tr>`;
    })
    .join("");

  const tableClass =
    visibleDays.length === 1
      ? "parent-timetable-table is-single-day"
      : "parent-timetable-table";

  return `<div class="parent-timetable-print-heading">${summary}
    <button type="button" class="parent-receipt-button" data-timetable-print><i class="fa-solid fa-print" aria-hidden="true"></i> Print timetable</button>
  </div><div class="parent-table-container"><table class="${tableClass}">
    <thead>
      <tr>
        <th>Time</th>
        ${visibleDays.map((day) => `<th>${parentEscape(day)}</th>`).join("")}
      </tr>
    </thead>
    <tbody>${rows}</tbody>
  </table></div>`;
}

function printParentTimetable() {
  const table = document.querySelector(".parent-timetable-table");
  if (!table) return;
  const page = window.open("", "_blank", "width=1100,height=760");
  if (!page) {
    window.alert("Please allow pop-ups to print the timetable.");
    return;
  }
  const summaryElement = document.querySelector(".parent-timetable-summary");
  const classSummary = summaryElement?.cloneNode(true);
  classSummary?.querySelector(".parent-timetable-class-teacher")?.remove();
  const summary = summaryElement
    ? [
        classSummary?.textContent?.trim(),
        summaryElement
          .querySelector(".parent-timetable-class-teacher")
          ?.textContent?.trim()
          .replace(/\s+/g, " "),
      ]
        .filter(Boolean)
        .join(" · ")
    : "Class timetable";
  const days = Array.from(table.tHead?.rows[0]?.cells || []).slice(1);
  const dayPreview = days
    .map((day, dayIndex) => {
      const entries = Array.from(table.tBodies[0]?.rows || [])
        .map((row) => {
          const time = row.cells[0]?.textContent || "-";
          const lesson =
            row.cells.length === 2 && row.cells[1].colSpan > 1
              ? row.cells[1]
              : row.cells[dayIndex + 1];
          return `<div class="preview-entry"><div class="preview-time">${parentEscape(time)}</div><div>${lesson?.innerHTML || "—"}</div></div>`;
        })
        .join("");
      return `<section class="preview-day"><h2>${parentEscape(day.textContent)}</h2>${entries}</section>`;
    })
    .join("");
  const student = parentRecordState.student;
  page.document
    .write(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Class timetable</title>
    <style>
      *{box-sizing:border-box}
      body{font:14px/1.5 system-ui,sans-serif;color:#172033;background:#f1f5f9;margin:0;padding:16px}
      main,nav{max-width:1100px;margin:auto}
      main{background:white;border:1px solid #cbd5e1;border-radius:12px;padding:18px}
      nav{display:flex;justify-content:space-between;margin-bottom:12px}
      button{font:600 14px system-ui;background:#2563eb;color:white;border:1px solid #2563eb;border-radius:20px;padding:10px 16px;cursor:pointer}
      button.close{background:white;color:#334155;border-color:#cbd5e1}
      table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:12px}
      th,td{border:1px solid #cbd5e1;padding:8px;text-align:left;overflow-wrap:break-word}
      small{display:block;color:#475569}thead{display:table-header-group}tr{break-inside:avoid}
      .preview-days{display:none}
      @media screen and (max-width:760px){
        body{padding:10px;overflow-wrap:anywhere}
        main{padding:14px;min-width:0}
        h1{font-size:1.5rem;line-height:1.25;margin:0 0 12px}
        nav{gap:8px}button{padding:9px 12px}
        table{display:none}
        .preview-days{display:grid;gap:14px}
        .preview-day{border:1px solid #cbd5e1;border-radius:10px;overflow:hidden}
        .preview-day h2{font-size:1rem;margin:0;background:#e2e8f0;padding:8px 10px}
        .preview-entry{display:grid;grid-template-columns:minmax(75px, 35%) minmax(0,1fr);gap:8px;padding:9px;border-top:1px solid #cbd5e1}
        .preview-time{font-size:12px;color:#475569}
      }
      @media print{body{background:white;padding:0}main{border:0;padding:0}nav,.preview-days{display:none}table{display:table}}
      @page{size:landscape;margin:10mm}
    </style></head><body>
    <nav><button class="close" onclick="window.close()">Close</button><button onclick="window.print()">Print timetable</button></nav>
    <main><h1>Class timetable</h1><p>${parentEscape(student?.profiles?.full_name || "Student")} · ${parentEscape(student?.student_id || "-")}</p>
    <p>${parentEscape(summary)}</p>${table.outerHTML}<div class="preview-days">${dayPreview}</div></main></body></html>`);
  page.document.close();
}

function matchesParentRecordFilters(context, filters) {
  return Object.entries(filters).every(([key, value]) => {
    if (!value) return true;
    if (Array.isArray(value)) {
      return !value.length || value.includes(String(context[key] || ""));
    }
    if (key === "semesterNumber") {
      return getParentSemesterNumber(context.termName) === value;
    }
    return String(context[key] || "") === value;
  });
}

function parseParentRecordFilterIds(value) {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function normalizeParentRecordFilterValue(value) {
  return String(value || "")
    .trim()
    .replace(/\s+/g, " ")
    .toLocaleLowerCase();
}

function getParentSemesterNumber(termName) {
  const name = String(termName || "");
  if (/\b(?:1(?:st)?|first|term\s*1|semester\s*1|one|i)\b/i.test(name))
    return 1;
  if (/\b(?:2(?:nd)?|second|term\s*2|semester\s*2|two|ii)\b/i.test(name))
    return 2;
  return null;
}

function parentStatusClass(status) {
  const normalized = String(status || "")
    .trim()
    .toLowerCase();
  if (["paid", "present", "completed"].includes(normalized))
    return "status-success";
  if (["unpaid", "absent", "overdue"].includes(normalized))
    return "status-danger";
  if (["partial", "late", "pending"].includes(normalized))
    return "status-warning";
  if (["excused", "transferred"].includes(normalized)) return "status-info";
  return "status-neutral";
}

function renderFeesStats(fees) {
  if (!fees.length) return "";
  const totalsByCurrency = new Map();
  for (const fee of fees) {
    const code = fee.currency_code || "USD";
    if (!totalsByCurrency.has(code)) {
      totalsByCurrency.set(code, { total: 0, paid: 0, balance: 0 });
    }
    const entry = totalsByCurrency.get(code);
    entry.total += Number(fee.total_fees || 0);
    entry.paid += Number(fee.total_paid || 0);
    entry.balance += Number(fee.balance || 0);
  }
  const joinMoney = (field) =>
    [...totalsByCurrency.entries()]
      .map(([code, vals]) => parentEscape(parentMoney(vals[field], code)))
      .join(" · ");
  const hasBalance = [...totalsByCurrency.values()].some((v) => v.balance > 0);
  return `
    <div class="parent-stats-grid">
      <div class="parent-stat-card">
        <span class="parent-stat-label">Total fees</span>
        <span class="parent-stat-value text-primary">${joinMoney("total")}</span>
        <span class="parent-stat-sub">${fees.length} fee ${fees.length === 1 ? "record" : "records"}</span>
      </div>
      <div class="parent-stat-card">
        <span class="parent-stat-label">Total paid</span>
        <span class="parent-stat-value text-success">${joinMoney("paid")}</span>
        <span class="parent-stat-sub">Payments recorded</span>
      </div>
      <div class="parent-stat-card">
        <span class="parent-stat-label">Balance</span>
        <span class="parent-stat-value ${hasBalance ? "text-danger" : "text-success"}">${joinMoney("balance")}</span>
        <span class="parent-stat-sub">${hasBalance ? "Remaining due" : "All settled"}</span>
      </div>
    </div>
  `;
}

function renderFeesAndPayments(fees) {
  const sortedFees = [...(fees || [])].sort(compareParentFeeRecords);
  const feeIds = new Set(sortedFees.map((fee) => fee.id));
  const feeCurrencyById = new Map(
    sortedFees.map((fee) => [String(fee.id), fee.currency_code]),
  );
  const payments = (parentRecordState.payments || [])
    .filter((payment) => feeIds.has(payment.student_fee_id))
    .sort(compareParentPayments);
  const feeRows = sortedFees
    .map((fee) => {
      const breakdown = parseBreakdown(fee.fee_breakdown);
      const status = fee.status || "Unpaid";
      return `<tr>
        <td>${parentEscape(fee.terms?.name || "-")}</td>
        <td>${breakdown.length ? `<ul>${breakdown.map((item) => `<li>${parentEscape(item.fee_name || "Fee item")}: ${parentMoney(item.amount, fee.currency_code)}</li>`).join("")}</ul>` : "-"}</td>
        <td class="money">${parentMoney(fee.total_fees, fee.currency_code)}</td>
        <td class="money">${parentMoney(fee.total_paid, fee.currency_code)}</td>
        <td class="money">${parentMoney(fee.balance, fee.currency_code)}</td>
        <td><span class="status-pill ${parentStatusClass(status)}">${parentEscape(status)}</span></td>
        <td>${parentEscape(getParentRecordContext(fee, "fees").schoolName || "-")}</td>
        <td>${parentEscape(fee.academic_years?.year_label || "-")}</td>
        <td>${parentEscape(fee.classes?.name || "-")}</td>
      </tr>`;
    })
    .join("");
  const paymentRows = payments
    .map((payment) => {
      const allocations = Array.isArray(payment.payment_allocations)
        ? payment.payment_allocations
        : [];
      const allocationsHtml = allocations.length
        ? `<ul>${allocations
            .map(
              (alloc) =>
                `<li>${parentEscape(alloc.item_name || "Fee item")}: <strong>${parentMoney(alloc.amount, feeCurrencyById.get(String(payment.student_fee_id)))}</strong></li>`,
            )
            .join("")}</ul>`
        : '<span style="color: #60708a; font-style: italic;">General payment</span>';

      return `<tr>
        <td>${parentPaymentDate(payment)}</td>
        <td>${allocationsHtml}</td>
        <td class="money">${parentMoney(payment.amount, feeCurrencyById.get(String(payment.student_fee_id)))}</td>
        <td><button type="button" class="parent-receipt-button" data-payment-receipt="${parentEscape(payment.id)}" aria-label="View payment receipt"><i class="fa-solid fa-receipt" aria-hidden="true"></i> View receipt</button></td>
        <td>${parentEscape(payment.payment_method || "Cash / Other")}</td>
        <td>${payment.reference_number ? `<code>${parentEscape(payment.reference_number)}</code>` : "-"}</td>
        <td>${parentEscape(payment.notes || "-")}</td>
      </tr>`;
    })
    .join("");
  return `${renderFeesStats(fees)}<div class="parent-attendance-history-heading"><h3>Fee balances</h3>
    <button type="button" class="parent-receipt-button" data-fees-print-all ${fees.length ? "" : "disabled"}><i class="fa-solid fa-print" aria-hidden="true"></i> Print balances</button></div>
    <div class="parent-table-container" id="parentFeeBalancesTable"><table><thead><tr><th>Semester</th><th>Fee items</th><th>Total</th><th>Paid</th><th>Balance</th><th>Status</th><th>School</th><th>Academic year</th><th>Class</th></tr></thead><tbody>${feeRows}</tbody></table></div><h3>Payment history</h3>${payments.length ? `<div class="parent-table-container"><table><thead><tr><th>Date</th><th>Allocated items</th><th>Amount</th><th>Receipt</th><th>Method</th><th>Reference</th><th>Note</th></tr></thead><tbody>${paymentRows}</tbody></table></div>` : '<p class="parent-empty">No payments are recorded for the selected fees.</p>'}`;
}

function printParentFeeBalances() {
  const table = document.querySelector("#parentFeeBalancesTable table");
  if (!table?.tBodies[0]?.rows.length) return;
  const page = window.open("", "_blank", "width=1100,height=760");
  if (!page) {
    window.alert("Please allow pop-ups to print the fee balances.");
    return;
  }
  const labels = Array.from(
    table.tHead.rows[0].cells,
    (cell) => cell.textContent,
  );
  const cards = Array.from(
    table.tBodies[0].rows,
    (row) =>
      `<article><dl>${Array.from(
        row.cells,
        (cell, index) =>
          `<dt>${parentEscape(labels[index])}</dt><dd>${parentEscape(cell.innerText.trim())}</dd>`,
      ).join("")}</dl></article>`,
  ).join("");
  const student = parentRecordState.student;
  page.document
    .write(`<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1"><title>Fee balances</title>
    <style>
      *{box-sizing:border-box}
      body{font:15px/1.5 system-ui,sans-serif;color:#172033;background:#f1f5f9;margin:0;padding:16px}
      main,nav{max-width:1100px;margin:auto}
      main{background:white;border:1px solid #cbd5e1;border-radius:12px;padding:18px}
      nav{display:flex;justify-content:space-between;gap:8px;margin-bottom:12px}
      button{font:600 14px system-ui;background:#2563eb;color:white;border:1px solid #2563eb;border-radius:20px;padding:10px 16px;cursor:pointer}
      button.close{background:white;color:#334155;border-color:#cbd5e1}
      table{border-collapse:collapse;width:100%;font-size:12px;table-layout:fixed}
      th,td{border:1px solid #cbd5e1;padding:7px;text-align:left;overflow-wrap:anywhere}
      ul{padding-left:16px;margin:0}thead{display:table-header-group}tr,article{break-inside:avoid}
      .cards{display:none}
      .cards article{border:1px solid #cbd5e1;border-radius:10px;padding:12px;margin:10px 0}
      dl{display:grid;grid-template-columns:minmax(85px,1fr) minmax(0,2fr);gap:8px;margin:0}
      dt{color:#475569}dd{margin:0;overflow-wrap:anywhere}
      @media screen and (max-width:760px){body{padding:10px}main{padding:14px}table{display:none}.cards{display:block}}
      @media print{body{background:white;padding:0}main{border:0;padding:0}nav,.cards{display:none}table{display:table}}
      @page{size:landscape;margin:10mm}
    </style></head><body>
    <nav><button class="close" onclick="window.close()">Close</button><button onclick="window.print()">Print balances</button></nav>
    <main><h1>Fee balances</h1><p>${parentEscape(student?.profiles?.full_name || "Student")} · ${parentEscape(student?.student_id || "-")}</p>
    ${table.outerHTML}<div class="cards">${cards}</div></main></body></html>`);
  page.document.close();
}

function renderAttendanceStats(records) {
  const total = records.length;
  let present = 0;
  let absent = 0;
  let late = 0;
  let excused = 0;

  records.forEach((row) => {
    const status = String(row.status || "")
      .trim()
      .toLowerCase();
    if (status === "present") present++;
    else if (status === "absent") absent++;
    else if (status === "late") late++;
    else if (status === "excused") excused++;
  });

  const rate = total > 0 ? Math.round((present / total) * 100) : 0;
  const rateClass =
    rate >= 85 ? "text-success" : rate >= 70 ? "text-warning" : "text-danger";

  const extraCard =
    late > 0 || excused > 0
      ? `<div class="parent-stat-card">
        <span class="parent-stat-label">Late &amp; excused</span>
        <span class="parent-stat-value text-warning">${late + excused}</span>
        <span class="parent-stat-sub">${late} late · ${excused} excused</span>
      </div>`
      : "";

  return `
    <div class="parent-stats-grid">
      <div class="parent-stat-card">
        <span class="parent-stat-label">Attendance rate</span>
        <span class="parent-stat-value ${rateClass}">${rate}%</span>
        <span class="parent-stat-sub">${present} of ${total} recorded sessions</span>
      </div>
      <div class="parent-stat-card">
        <span class="parent-stat-label">Present</span>
        <span class="parent-stat-value text-success">${present}</span>
        <span class="parent-stat-sub">Sessions attended</span>
      </div>
      <div class="parent-stat-card">
        <span class="parent-stat-label">Absent</span>
        <span class="parent-stat-value text-danger">${absent}</span>
        <span class="parent-stat-sub">Missed sessions</span>
      </div>
      ${extraCard}
    </div>
  `;
}

function parentAttendancePeriod(session) {
  const period = session.periods;
  if (period?.start_time && period?.end_time) {
    return `${String(period.start_time).slice(0, 5)} – ${String(period.end_time).slice(0, 5)}`;
  }
  return period?.name || "-";
}

function printParentAttendanceRecords(records) {
  if (!records.length) return;
  const page = window.open("", "_blank", "width=1100,height=760");
  if (!page) {
    window.alert("Please allow pop-ups to print this attendance record.");
    return;
  }
  const student = parentRecordState.student;
  const labels = [
    "Date",
    "Period",
    "Status",
    "Entered by",
    "Subject",
    "Semester",
    "School",
    "Academic year",
    "Class",
  ];
  const recordValues = records.map((row) => {
    const session = row.attendance || {};
    const ctx = getParentRecordContext(row, "attendance");
    const values = [
      parentDate(session.date),
      parentAttendancePeriod(session),
      row.status || "-",
      [
        getParentAttendanceAuthor(session)?.full_name,
        getParentAttendanceAuthor(session)?.role,
      ]
        .filter(Boolean)
        .join(" · ") || "Unknown",
      session.subjects?.name || "-",
      ctx.termName || "-",
      ctx.schoolName || "-",
      ctx.yearName || "-",
      ctx.className || "-",
    ];
    return values;
  });
  const rows = recordValues
    .map(
      (values) =>
        `<tr>${values.map((value) => `<td>${parentEscape(value)}</td>`).join("")}</tr>`,
    )
    .join("");
  const cards = recordValues
    .map(
      (values) =>
        `<article><dl>${values.map((value, index) => `<dt>${labels[index]}</dt><dd>${parentEscape(value)}</dd>`).join("")}</dl></article>`,
    )
    .join("");
  page.document
    .write(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Attendance record</title>
    <style>body{font:15px/1.5 system-ui,sans-serif;color:#172033;background:#f1f5f9;margin:0;padding:20px}main,nav{max-width:640px;margin:auto}main{background:white;border:1px solid #dce4ef;border-radius:14px;padding:24px}nav{display:flex;justify-content:space-between;margin-bottom:14px;gap:10px}button{background:#2563eb;color:white;border:1px solid #2563eb;border-radius:20px;padding:10px 18px;font:600 14px system-ui;cursor:pointer}button.close{background:white;color:#334155;border-color:#cbd5e1}dl{display:grid;grid-template-columns:1fr 2fr;gap:10px}dt{color:#475569}dd{margin:0;overflow-wrap:anywhere}@media print{body{background:white;padding:0}main{border:0}nav{display:none}}</style></head><body>
    <nav><button class="close" onclick="window.close()">Close</button><button onclick="window.print()">Print records</button></nav>
    <main><h1>Attendance history</h1><p>${parentEscape(student?.profiles?.full_name || "Student")} · ${parentEscape(student?.student_id || "-")}</p>
    <table><thead><tr>${labels.map((label) => `<th>${label}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table>
    <section class="record-cards" aria-label="Attendance records">${cards}</section></main>
    <style>
      *{box-sizing:border-box}
      main,nav{max-width:1100px}
      table{border-collapse:collapse;width:100%;font-size:12px;table-layout:fixed}
      th,td{border:1px solid #cbd5e1;padding:7px;text-align:left;overflow-wrap:break-word}
      thead{display:table-header-group}tr,article{break-inside:avoid}
      .record-cards{display:none}
      .record-cards article{border:1px solid #cbd5e1;border-radius:12px;padding:12px;margin:12px 0}
      .record-cards dl{margin:0;grid-template-columns:minmax(85px,1fr) minmax(0,2fr)}
      @media screen and (max-width:760px){
        body{padding:12px}
        main{padding:16px}
        main table{display:none}
        .record-cards{display:block}
      }
      @media print{
        main,nav{max-width:none}
        main{padding:0}
        main table{display:table}
        .record-cards{display:none}
      }
      @page{size:landscape;margin:10mm}
    </style></body></html>`);
  page.document.close();
}

function renderAttendance(records) {
  const sortedRecords = [...(records || [])].sort(
    compareParentAttendanceRecords,
  );
  parentRecordState.visibleAttendance = sortedRecords;
  const statsHtml = renderAttendanceStats(sortedRecords);
  const rows = sortedRecords
    .map((row) => {
      const session = row.attendance || {};
      const ctx = getParentRecordContext(row, "attendance");
      const status = row.status || "-";
      return `<tr>
        <td>${parentDate(session.date)}</td>
        <td>${parentEscape(parentAttendancePeriod(session))}</td>
        <td><span class="status-pill ${parentStatusClass(status)}">${parentEscape(status)}</span></td>
        <td>${renderParentAttendanceAuthor(session)}</td>
        <td>${parentEscape(session.subjects?.name || "-")}</td>
        <td>${parentEscape(ctx.termName || "-")}</td>
        <td>${parentEscape(ctx.schoolName || "-")}</td>
        <td>${parentEscape(ctx.yearName || "-")}</td>
        <td>${parentEscape(ctx.className || "-")}</td>
      </tr>`;
    })
    .join("");

  return `
    ${statsHtml}
    <div class="parent-attendance-history-heading">
      <h3>Attendance history</h3>
      <button type="button" class="parent-receipt-button" data-attendance-print-all><i class="fa-solid fa-print" aria-hidden="true"></i> Print records</button>
    </div>
    <div class="parent-table-container">
      <table>
        <thead>
          <tr>
            <th>Date</th>
            <th>Period</th>
            <th>Status</th>
            <th>Entered by</th>
            <th>Subject</th>
            <th>Semester</th>
            <th>School</th>
            <th>Academic year</th>
            <th>Class</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  `;
}

function renderGradesStats(records) {
  let totalScore = 0;
  let totalMax = 0;
  let validCount = 0;
  let passedCount = 0;
  let sumPercentages = 0;

  records.forEach((row) => {
    const grade = getOneRelation(row.grades) || {};
    const category = getOneRelation(grade.assessment_categories) || {};
    const score = Number(row.score);
    const categoryMax = Number(category.marks);

    if (Number.isFinite(score)) {
      totalScore += score;
    }
    if (Number.isFinite(categoryMax) && categoryMax > 0) {
      totalMax += categoryMax;
      if (Number.isFinite(score)) {
        const percentage = (score / categoryMax) * 100;
        sumPercentages += percentage;
        validCount++;
        if (percentage >= 70) passedCount++;
      }
    }
  });

  const avgPct = validCount
    ? totalMax > 0
      ? (totalScore / totalMax) * 100
      : sumPercentages / validCount
    : 0;

  const letterGrade =
    avgPct >= 90
      ? "A"
      : avgPct >= 80
        ? "B"
        : avgPct >= 70
          ? "C"
          : avgPct >= 60
            ? "D"
            : "F";

  const gradeClass =
    avgPct >= 80
      ? "text-success"
      : avgPct >= 70
        ? "text-warning"
        : "text-danger";

  return `
    <div class="parent-stats-grid">
      <div class="parent-stat-card">
        <span class="parent-stat-label">Average category score</span>
        <span class="parent-stat-value ${gradeClass}">${validCount > 0 ? avgPct.toFixed(1) + "%" : "-"}</span>
        <span class="parent-stat-sub">${validCount > 0 ? `Grade ${letterGrade} performance` : "No scores yet"}</span>
      </div>
      <div class="parent-stat-card">
        <span class="parent-stat-label">Total points</span>
        <span class="parent-stat-value text-primary">${totalScore}${totalMax > 0 ? ` <small style="font-size:1rem;color:#8b99ad;">/ ${totalMax}</small>` : ""}</span>
        <span class="parent-stat-sub">Cumulative marks scored</span>
      </div>
      <div class="parent-stat-card">
        <span class="parent-stat-label">Assessment categories</span>
        <span class="parent-stat-value">${validCount}</span>
        <span class="parent-stat-sub">${validCount > 0 ? `${passedCount} of ${validCount} passed (≥70%)` : "Recorded grades"}</span>
      </div>
    </div>
  `;
}

function renderGrades(records) {
  const sortedRecords = [...(records || [])].sort(compareParentGradeRecords);
  parentRecordState.visibleGrades = sortedRecords;
  const statsHtml = renderGradesStats(sortedRecords);
  const recordsBySubject = new Map();
  sortedRecords.forEach((row) => {
    const grade = row.grades || {};
    const subjectName = String(grade.subjects?.name || "Unassigned subject");
    if (!recordsBySubject.has(subjectName))
      recordsBySubject.set(subjectName, []);
    recordsBySubject.get(subjectName).push(row);
  });

  const subjectSections = [...recordsBySubject.entries()]
    .map(([subjectName, subjectRecords]) => [
      subjectName,
      [...subjectRecords].sort(compareParentGradeRecords),
    ])
    .sort(([subjectA, rowsA], [subjectB, rowsB]) => {
      const recencyDiff = compareParentGradeRecords(rowsA[0], rowsB[0]);
      return recencyDiff !== 0 ? recencyDiff : subjectA.localeCompare(subjectB);
    })
    .map(([subjectName, subjectRecords]) => {
      let subjScore = 0;
      let subjMax = 0;
      let subjValid = 0;
      const rows = subjectRecords
        .map((row) => {
          const grade = row.grades || {};
          const ctx = getParentRecordContext(row, "grades");
          const creatorId = grade.created_by ? String(grade.created_by) : null;
          const creator =
            (creatorId && parentRecordState.gradeCreators?.get(creatorId)) ||
            null;
          const scoreNum = Number(row.score);
          const maxNum = Number(grade.assessment_categories?.marks);
          if (Number.isFinite(scoreNum)) subjScore += scoreNum;
          if (Number.isFinite(maxNum) && maxNum > 0) {
            subjMax += maxNum;
            if (Number.isFinite(scoreNum)) subjValid++;
          }
          const scoreCell = Number.isFinite(scoreNum)
            ? `<strong class="grade-score">${parentEscape(row.score)}</strong>`
            : parentEscape(row.score ?? "-");
          return `<tr><td class="grade-date">${parentDate(grade.date_recorded || row.created_at)}</td><td>${parentEscape(grade.assessment_categories?.name || "-")}</td><td class="money">${scoreCell}</td><td class="money">${parentEscape(grade.assessment_categories?.marks ?? "-")}</td><td>${renderParentRecordAuthor(creator, creatorId)}</td><td>${parentEscape(grade.assessments?.name || "-")}</td><td>${parentEscape(ctx.schoolName || "-")}</td><td>${parentEscape(ctx.yearName || "-")}</td><td>${parentEscape(ctx.termName || "-")}</td><td>${parentEscape(ctx.className || "-")}</td></tr>`;
        })
        .join("");

      const subjPct =
        subjValid > 0 && subjMax > 0 ? (subjScore / subjMax) * 100 : null;
      const subjTone =
        subjPct === null
          ? "status-neutral"
          : subjPct >= 80
            ? "status-success"
            : subjPct >= 70
              ? "status-warning"
              : "status-danger";
      const subjBadges = [
        subjPct !== null
          ? `<span class="status-pill ${subjTone}">${subjPct.toFixed(1)}% avg</span>`
          : "",
        subjMax > 0
          ? `<span class="status-pill status-neutral">${parentEscape(subjScore)} / ${parentEscape(subjMax)}</span>`
          : "",
        `<span class="status-pill status-neutral">${subjectRecords.length} ${subjectRecords.length === 1 ? "entry" : "entries"}</span>`,
      ]
        .filter(Boolean)
        .join("");

      return `
        <section class="parent-grade-subject-group">
          <div class="parent-grade-subject-header">
            <h3>${parentEscape(subjectName)}</h3>
            <div class="parent-grade-subject-pills">${subjBadges}</div>
          </div>
          <div class="parent-table-container">
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Category</th>
                  <th>Score</th>
                  <th>Maximum</th>
                  <th>Entered by</th>
                  <th>Assessment</th>
                  <th>School</th>
                  <th>Academic year</th>
                  <th>Semester</th>
                  <th>Class</th>
                </tr>
              </thead>
              <tbody>${rows}</tbody>
            </table>
          </div>
        </section>
      `;
    })
    .join("");

  return `${statsHtml}<div class="parent-attendance-history-heading"><h3>Grade records</h3>
    <button type="button" class="parent-receipt-button" data-grades-print-all ${records.length ? "" : "disabled"}><i class="fa-solid fa-print" aria-hidden="true"></i> Print records</button>
    </div>${subjectSections}`;
}

function printParentGrades(records) {
  if (!records.length) return;
  const groups = Array.from(
    document.querySelectorAll(".parent-grade-subject-group"),
  );
  if (!groups.length) return;
  const page = window.open("", "_blank", "width=1100,height=760");
  if (!page) {
    window.alert("Please allow pop-ups to print these grade records.");
    return;
  }
  const content = groups
    .map((group) => {
      const table = group.querySelector("table");
      if (!table) return "";
      const labels = Array.from(
        table.tHead.rows[0].cells,
        (cell) => cell.textContent,
      );
      const cards = Array.from(
        table.tBodies[0].rows,
        (row) =>
          `<article><dl>${Array.from(
            row.cells,
            (cell, index) =>
              `<dt>${parentEscape(labels[index])}</dt><dd>${parentEscape(cell.innerText.trim())}</dd>`,
          ).join("")}</dl></article>`,
      ).join("");
      return `<section><h2>${parentEscape(group.querySelector("h3")?.textContent || "Subject")}</h2>
      ${table.outerHTML}<div class="cards">${cards}</div></section>`;
    })
    .join("");
  const student = parentRecordState.student;
  page.document
    .write(`<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1"><title>Grade records</title>
    <style>
      *{box-sizing:border-box}
      body{font:15px/1.5 system-ui,sans-serif;color:#172033;background:#f1f5f9;margin:0;padding:16px}
      main,nav{max-width:1100px;margin:auto}
      main{background:white;border:1px solid #cbd5e1;border-radius:12px;padding:18px}
      nav{display:flex;justify-content:space-between;gap:8px;margin-bottom:12px}
      button{font:600 14px system-ui;background:#2563eb;color:white;border:1px solid #2563eb;border-radius:20px;padding:10px 16px;cursor:pointer}
      button.close{background:white;color:#334155;border-color:#cbd5e1}
      table{border-collapse:collapse;width:100%;font-size:12px;table-layout:fixed}
      th,td{border:1px solid #cbd5e1;padding:7px;text-align:left;overflow-wrap:anywhere}
      small{display:block;color:#475569}thead{display:table-header-group}tr,article{break-inside:avoid}
      .cards{display:none}
      .cards article{border:1px solid #cbd5e1;border-radius:10px;padding:12px;margin:10px 0}
      dl{display:grid;grid-template-columns:minmax(85px,1fr) minmax(0,2fr);gap:8px;margin:0}
      dt{color:#475569}dd{margin:0;overflow-wrap:anywhere}
      @media screen and (max-width:760px){body{padding:10px}main{padding:14px}section table{display:none}.cards{display:block}}
      @media print{body{background:white;padding:0}main{border:0;padding:0}nav,.cards{display:none}section table{display:table}}
      @page{size:landscape;margin:10mm}
    </style></head><body>
    <nav><button class="close" onclick="window.close()">Close</button><button onclick="window.print()">Print records</button></nav>
    <main><h1>Grade records</h1><p>${parentEscape(student?.profiles?.full_name || "Student")} · ${parentEscape(student?.student_id || "-")}</p>
    ${content}</main></body></html>`);
  page.document.close();
}

function getParentAttendanceAuthor(session) {
  if (session?.created_by)
    return (
      parentRecordState.attendanceAuthors?.get(String(session.created_by)) ||
      null
    );
  return session?.profiles || null;
}

function renderParentAttendanceAuthor(session) {
  return parentEscape(
    getParentAttendanceAuthor(session)?.full_name || "Unknown",
  );
}

function renderParentRecordAuthor(profile, profileId) {
  if (!profile && profileId && parentRecordState.gradeCreators?.size) {
    profile = parentRecordState.gradeCreators.get(String(profileId)) || null;
  }
  if (!profile) {
    return `<span class="table-muted">Unknown</span>`;
  }
  const name = parentEscape(profile.full_name || "Unknown");
  const role = profile.role
    ? parentEscape(
        String(profile.role).charAt(0).toUpperCase() +
          String(profile.role).slice(1).toLowerCase(),
      )
    : null;
  const staffId = profile.teachers?.staff_id
    ? parentEscape(profile.teachers.staff_id)
    : null;

  const meta = [role, staffId].filter(Boolean).join(" · ");
  if (meta) {
    return `<span class="parent-record-author"><strong>${name}</strong><small>${meta}</small></span>`;
  }
  return `<span class="parent-record-author"><strong>${name}</strong></span>`;
}

function parseBreakdown(value) {
  if (!value) return [];
  try {
    const parsed = typeof value === "string" ? JSON.parse(value) : value;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function parseParentRecordDateMs(value) {
  if (!value) return -Infinity;
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value.trim())) {
    const [year, month, day] = value.trim().split("-").map(Number);
    return Date.UTC(year, month - 1, day);
  }
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : -Infinity;
}

function compareParentDateDesc(valueA, valueB) {
  const first = parseParentRecordDateMs(valueA);
  const second = parseParentRecordDateMs(valueB);
  if (first === second) return 0;
  return second > first ? 1 : -1;
}

function compareParentAttendanceRecords(a, b) {
  const sessionA = a?.attendance || {};
  const sessionB = b?.attendance || {};
  const dateDiff = compareParentDateDesc(
    sessionA.date || a?.created_at,
    sessionB.date || b?.created_at,
  );
  if (dateDiff !== 0) return dateDiff;

  const createdDiff = compareParentDateDesc(a?.created_at, b?.created_at);
  if (createdDiff !== 0) return createdDiff;

  return String(sessionB.periods?.start_time || "").localeCompare(
    String(sessionA.periods?.start_time || ""),
  );
}

function compareParentGradeRecords(a, b) {
  const gradeA = a?.grades || {};
  const gradeB = b?.grades || {};
  const dateDiff = compareParentDateDesc(
    gradeA.date_recorded || a?.created_at,
    gradeB.date_recorded || b?.created_at,
  );
  if (dateDiff !== 0) return dateDiff;
  return compareParentDateDesc(a?.created_at, b?.created_at);
}

function compareParentFeeRecords(a, b) {
  const yearDiff = String(b?.academic_years?.year_label || "").localeCompare(
    String(a?.academic_years?.year_label || ""),
    undefined,
    { numeric: true, sensitivity: "base" },
  );
  if (yearDiff !== 0) return yearDiff;

  const termA = getParentSemesterNumber(a?.terms?.name) || 0;
  const termB = getParentSemesterNumber(b?.terms?.name) || 0;
  if (termA !== termB) return termB - termA;

  return compareParentDateDesc(a?.created_at, b?.created_at);
}

function pickNewestParentTimetable(timetables) {
  const rows = Array.isArray(timetables) ? timetables.filter(Boolean) : [];
  if (!rows.length) return null;
  return [...rows].sort((a, b) => {
    const activeA =
      String(a.academic_years?.status || "")
        .trim()
        .toLowerCase() === "active";
    const activeB =
      String(b.academic_years?.status || "")
        .trim()
        .toLowerCase() === "active";
    if (activeA !== activeB) return activeB ? 1 : -1;

    const yearDiff = String(b.academic_years?.year_label || "").localeCompare(
      String(a.academic_years?.year_label || ""),
      undefined,
      { numeric: true, sensitivity: "base" },
    );
    if (yearDiff !== 0) return yearDiff;

    return compareParentDateDesc(a.created_at, b.created_at);
  })[0];
}

function getParentPaymentDateValue(payment) {
  return payment?.payment_date || payment?.created_at || null;
}

function compareParentPayments(a, b) {
  const dateDiff = compareParentDateDesc(
    getParentPaymentDateValue(a),
    getParentPaymentDateValue(b),
  );
  if (dateDiff !== 0) return dateDiff;
  return compareParentDateDesc(a?.created_at, b?.created_at);
}

function parentPaymentDate(payment) {
  const value = getParentPaymentDateValue(payment);
  // A database date has no time zone. Preserve its calendar day in every locale.
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [year, month, day] = value.split("-").map(Number);
    const date = new Date(year, month - 1, day);
    return date.toLocaleDateString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  }
  return parentDate(value);
}

function openParentPaymentReceipt(payment, fee) {
  const receipt = window.open("", "_blank", "width=760,height=850");
  if (!receipt) {
    window.alert("Please allow pop-ups to open the payment receipt.");
    return;
  }
  const student = parentRecordState.student;
  const school = parentRecordState.schools.get(String(payment.school_id));
  const allocations = Array.isArray(payment.payment_allocations)
    ? payment.payment_allocations
    : [];
  const items = allocations.length
    ? allocations
        .map(
          (item) =>
            `<li>${parentEscape(item.item_name || "Fee item")} · ${parentEscape(parentMoney(item.amount, fee.currency_code))}</li>`,
        )
        .join("")
    : "<li>General payment</li>";
  receipt.document
    .write(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Payment receipt</title>
    <style>body{font:15px/1.5 system-ui,sans-serif;color:#172033;background:#f1f5f9;margin:0;padding:24px}main,nav{max-width:660px;margin:auto}main{background:white;padding:28px;border:1px solid #dce4ef;border-radius:14px}nav{display:flex;justify-content:space-between;gap:12px;margin-bottom:14px}h1{font-size:24px;margin:4px 0}h2{font-size:18px}dl{display:grid;grid-template-columns:minmax(100px,1fr) 2fr;gap:10px;border-top:1px solid #dce4ef;padding-top:18px}dt{color:#475569}dd{margin:0;overflow-wrap:anywhere}button{font:600 14px system-ui,sans-serif;background:#2563eb;color:white;border:1px solid #2563eb;border-radius:20px;padding:10px 18px;cursor:pointer}button.close{background:white;color:#334155;border-color:#cbd5e1}button:focus-visible{outline:3px solid #60a5fa;outline-offset:2px}@media(max-width:480px){body{padding:12px}main{padding:18px}}@media print{body{background:white;padding:0}main{border:0}nav{display:none}}</style></head><body>
    <nav aria-label="Receipt actions"><button class="close" type="button" onclick="window.close()">Close receipt</button><button type="button" onclick="window.print()">Print receipt</button></nav><main>
    <p>${parentEscape(school || student?.schools?.school_name || "School")}</p><h1>Payment receipt</h1>
    <dl><dt>Payment date</dt><dd>${parentPaymentDate(payment)}</dd><dt>Student</dt><dd>${parentEscape(student?.profiles?.full_name || "Student")}</dd><dt>Student ID</dt><dd>${parentEscape(student?.student_id || "-")}</dd><dt>Reference</dt><dd>${parentEscape(payment.reference_number || payment.id || "-")}</dd><dt>Method</dt><dd>${parentEscape(payment.payment_method || "Cash / Other")}</dd><dt>Amount paid</dt><dd>${parentEscape(parentMoney(payment.amount, fee.currency_code))}</dd><dt>Notes</dt><dd>${parentEscape(payment.notes || "-")}</dd></dl>
    <h2>Allocated items</h2><ul>${items}</ul></main></body></html>`);
  receipt.document.close();
}

function parentMoney(value, currencyCode) {
  return window.formatSchoolMoney(value, currencyCode);
}

function parentDate(value) {
  if (!value) return "-";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "-"
    : date.toLocaleDateString(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric",
      });
}

function parentEscape(value) {
  return String(value ?? "").replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ],
  );
}

function showParentRecordsMessage(message, isError = false) {
  document.getElementById("recordStudentName").textContent = "Choose a student";
  document.getElementById("recordStudentDetails").textContent =
    "Your selection is checked against your active parent links.";
  const filters = document.getElementById("recordFilters");
  if (filters) filters.hidden = true;
  const content = document.getElementById("parentRecordsContent");
  content.setAttribute("aria-busy", "false");
  content.innerHTML = `<p class="parent-empty ${isError ? "parent-error" : ""}">${parentEscape(message)}<br><a href="parent-dashboard.html">Go to your dashboard</a></p>`;
}
