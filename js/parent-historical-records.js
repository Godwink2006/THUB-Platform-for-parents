const parentHistoricalStudentKey = "tHubParentSelectedStudentId";

let parentHistoricalState = {
  student: null,
  summaries: [],
  resultsBySummary: new Map(),
};

document.addEventListener("DOMContentLoaded", initializeParentHistoricalRecords);

function getRel(value) {
  return Array.isArray(value) ? (value[0] ?? null) : (value ?? null);
}

function escapeHist(value) {
  return String(value ?? "").replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ],
  );
}

async function initializeParentHistoricalRecords() {
  const client = window.supabaseClient;
  const content = document.getElementById("parentHistoricalContent");
  const summarySection = document.getElementById("historicalStudentSummary");
  const emptyState = document.getElementById("historicalEmptyState");
  if (!client || !content) return;

  try {
    const authCtx =
      typeof window.getAuthContext === "function"
        ? await window.getAuthContext()
        : null;
    let user = authCtx?.user;
    let profile = authCtx?.profile;

    if (!user) {
      const { data, error } = await client.auth.getUser();
      if (error || !data?.user) {
        window.location.replace("/index.html");
        return;
      }
      user = data.user;
    }

    if (!profile) {
      const { data, error } = await client
        .from("profiles")
        .select("role, status")
        .eq("id", user.id)
        .single();
      if (error) throw error;
      profile = data;
    }

    if (
      String(profile?.role || "").toLowerCase() !== "parent" ||
      String(profile?.status || "").toLowerCase() !== "active"
    ) {
      await client.auth.signOut();
      window.location.replace("/index.html");
      return;
    }

    const studentId = sessionStorage.getItem(parentHistoricalStudentKey);
    if (!studentId) {
      if (summarySection) summarySection.hidden = true;
      document.querySelector(".parent-record-panel")?.setAttribute("hidden", "");
      if (emptyState) emptyState.hidden = false;
      return;
    }

    const [
      { data: link, error: linkError },
      { data: student, error: studentError },
    ] = await Promise.all([
      client
        .from("parent_student_links")
        .select("student_id, school_id")
        .eq("parent_user_id", user.id)
        .eq("student_id", studentId)
        .eq("status", "active")
        .maybeSingle(),
      client
        .from("students")
        .select(
          "id, student_id, school_id, class_id, classes:class_id(name), schools:school_id(id, school_name), profiles(full_name, photo_url)",
        )
        .eq("id", studentId)
        .maybeSingle(),
    ]);

    if (linkError) throw linkError;
    if (!link) {
      sessionStorage.removeItem(parentHistoricalStudentKey);
      if (summarySection) summarySection.hidden = true;
      document.querySelector(".parent-record-panel")?.setAttribute("hidden", "");
      if (emptyState) {
        emptyState.hidden = false;
        emptyState.textContent =
          "That student is no longer linked to your account. Choose an available student from your dashboard.";
      }
      return;
    }

    if (studentError) throw studentError;
    if (!student) throw new Error("Selected student record is unavailable.");

    parentHistoricalState.student = student;
    renderHistoricalStudentHeader(student);

    const [summariesResult, resultsResult] = await Promise.all([
      client
        .from("historical_academic_summaries")
        .select(
          "id, school_id, student_id, class_id, academic_year_id, term_id, assessment_id, present_count, absent_count, notes, created_at, classes(id,name), academic_years(id,year_label,status), terms(id,name,status), assessments(id,name), schools:school_id(id,school_name)",
        )
        .eq("student_id", studentId)
        .eq("school_id", link.school_id)
        .order("created_at", { ascending: false }),
      client
        .from("historical_subject_results")
        .select(
          "id, summary_id, school_id, student_id, academic_year_id, term_id, assessment_id, subject_id, score, maximum_marks, remarks, subjects(id,name)",
        )
        .eq("student_id", studentId)
        .eq("school_id", link.school_id),
    ]);

    if (summariesResult.error) throw summariesResult.error;
    if (resultsResult.error) throw resultsResult.error;

    parentHistoricalState.summaries = summariesResult.data || [];
    const bySummary = new Map();
    for (const row of resultsResult.data || []) {
      const key = String(row.summary_id);
      if (!bySummary.has(key)) bySummary.set(key, []);
      bySummary.get(key).push(row);
    }
    for (const rows of bySummary.values()) {
      rows.sort((a, b) => {
        const nameA = getRel(a.subjects)?.name || "";
        const nameB = getRel(b.subjects)?.name || "";
        return nameA.localeCompare(nameB, undefined, { sensitivity: "base" });
      });
    }
    parentHistoricalState.resultsBySummary = bySummary;

    if (parentHistoricalState.summaries.length) {
      buildHistoricalFilters();
      document
        .querySelectorAll("#historicalFilters select")
        .forEach((select) =>
          select.addEventListener("change", renderHistoricalRecords),
        );
    }

    renderHistoricalRecords();
  } catch (error) {
    console.error("Could not load historical records:", error);
    content.setAttribute("aria-busy", "false");
    content.innerHTML =
      '<p class="parent-empty parent-error">Unable to load historical records right now. Please try again later.</p>';
  } finally {
    document.body.classList.remove("parent-auth-checking");
    document.querySelector(".parent-auth-loading")?.remove();
    document.documentElement.style.visibility = "";
  }
}

function renderHistoricalStudentHeader(student) {
  const name = student.profiles?.full_name || "Student";
  document.getElementById("historicalStudentName").textContent = name;
  document.getElementById("historicalStudentDetails").textContent =
    `Student ID: ${student.student_id || "Not assigned"} · Class: ${student.classes?.name || "Not assigned"} · School: ${student.schools?.school_name || "Not available"}`;

  const initials = document.getElementById("historicalStudentInitials");
  if (initials) {
    initials.textContent =
      name
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((part) => part[0])
        .join("")
        .toUpperCase() || "S";
  }

  const photo = document.getElementById("historicalStudentPhoto");
  if (!photo) return;
  photo.alt = `${name} photo`;
  const photoUrl = student.profiles?.photo_url;
  if (photoUrl) {
    try {
      const parsed = new URL(photoUrl, window.location.href);
      if (["https:", "http:"].includes(parsed.protocol)) {
        photo.src = parsed.href;
        photo.hidden = false;
        if (initials) initials.hidden = true;
      }
    } catch {
      photo.hidden = true;
    }
  }
  photo.onerror = () => {
    photo.hidden = true;
    if (initials) initials.hidden = false;
  };
}

function buildHistoricalFilters() {
  const summaries = parentHistoricalState.summaries || [];
  const filtersContainer = document.getElementById("historicalFilters");
  if (filtersContainer) filtersContainer.hidden = false;

  const yearOptions = new Map();
  const termOptions = new Map();
  const assessmentOptions = new Map();

  for (const s of summaries) {
    const yr = getRel(s.academic_years);
    if (s.academic_year_id && yr?.year_label) {
      yearOptions.set(String(s.academic_year_id), yr.year_label);
    }
    const tm = getRel(s.terms);
    if (s.term_id && tm?.name) {
      termOptions.set(String(s.term_id), tm.name);
    }
    const as = getRel(s.assessments);
    if (s.assessment_id && as?.name) {
      assessmentOptions.set(String(s.assessment_id), as.name);
    }
  }

  const fillSelect = (id, defaultLabel, map) => {
    const select = document.getElementById(id);
    if (!select) return;
    select.replaceChildren(new Option(defaultLabel, ""));
    [...map.entries()]
      .sort((a, b) =>
        a[1].localeCompare(b[1], undefined, {
          numeric: true,
          sensitivity: "base",
        }),
      )
      .forEach(([val, label]) => select.add(new Option(label, val)));
  };

  fillSelect("historicalYearFilter", "All years", yearOptions);
  fillSelect("historicalTermFilter", "All semesters", termOptions);
  fillSelect("historicalAssessmentFilter", "All assessments", assessmentOptions);
}

function renderHistoricalRecords() {
  const content = document.getElementById("parentHistoricalContent");
  if (!content) return;
  content.setAttribute("aria-busy", "false");

  const summaries = parentHistoricalState.summaries || [];
  if (!summaries.length) {
    content.innerHTML =
      '<p class="parent-empty">No historical academic records are available for this student yet.</p>';
    return;
  }

  const yearId = document.getElementById("historicalYearFilter")?.value || "";
  const termId = document.getElementById("historicalTermFilter")?.value || "";
  const assessmentId =
    document.getElementById("historicalAssessmentFilter")?.value || "";

  const visible = summaries.filter((s) => {
    if (yearId && String(s.academic_year_id) !== yearId) return false;
    if (termId && String(s.term_id) !== termId) return false;
    if (assessmentId && String(s.assessment_id) !== assessmentId) return false;
    return true;
  });

  if (!visible.length) {
    content.innerHTML =
      '<p class="parent-empty">No historical records match these filters.</p>';
    return;
  }

  content.innerHTML = visible.map(renderHistoricalSummaryCard).join("");
}

function renderHistoricalSummaryCard(summary) {
  const yearLabel = getRel(summary.academic_years)?.year_label || "Academic year";
  const termLabel = getRel(summary.terms)?.name || "Semester";
  const assessmentLabel = getRel(summary.assessments)?.name || "Assessment";
  const classLabel = getRel(summary.classes)?.name || "Class";
  const schoolLabel = getRel(summary.schools)?.school_name || "";

  const present = Number(summary.present_count || 0);
  const absent = Number(summary.absent_count || 0);
  const totalSessions = present + absent;
  const attendanceRate =
    totalSessions > 0 ? Math.round((present / totalSessions) * 100) : null;

  const subjectRows =
    parentHistoricalState.resultsBySummary.get(String(summary.id)) || [];

  let totalScore = 0;
  let totalMax = 0;
  for (const r of subjectRows) {
    const score = Number(r.score);
    const max = Number(r.maximum_marks);
    if (Number.isFinite(score)) totalScore += score;
    if (Number.isFinite(max) && max > 0) totalMax += max;
  }
  const avgPct =
    totalMax > 0 ? `${((totalScore / totalMax) * 100).toFixed(1)}%` : "-";

  const tableRowsHtml = subjectRows
    .map((r) => {
      const subjectName = getRel(r.subjects)?.name || "Subject";
      const score = Number(r.score);
      const max = Number(r.maximum_marks);
      const pct =
        Number.isFinite(score) && Number.isFinite(max) && max > 0
          ? `${((score / max) * 100).toFixed(1)}%`
          : "-";
      return `<tr>
        <td>${escapeHist(subjectName)}</td>
        <td>${Number.isFinite(score) ? escapeHist(score) : "-"}</td>
        <td>${Number.isFinite(max) ? escapeHist(max) : "-"}</td>
        <td>${escapeHist(pct)}</td>
        <td>${escapeHist(r.remarks || "-")}</td>
      </tr>`;
    })
    .join("");

  return `
    <article class="parent-historical-card">
      <div class="parent-historical-header">
        <div>
          <h3>${escapeHist(assessmentLabel)} · ${escapeHist(termLabel)}</h3>
          <p class="parent-historical-meta">${escapeHist(yearLabel)} · ${escapeHist(classLabel)}${schoolLabel ? ` · ${escapeHist(schoolLabel)}` : ""}</p>
        </div>
        <div class="parent-historical-pills">
          <span class="status-pill status-success">Present: ${present}</span>
          <span class="status-pill status-danger">Absent: ${absent}</span>
          ${attendanceRate !== null ? `<span class="status-pill status-info">Attendance: ${attendanceRate}%</span>` : ""}
          ${subjectRows.length ? `<span class="status-pill status-neutral">Average: ${escapeHist(avgPct)}</span>` : ""}
        </div>
      </div>
      ${summary.notes ? `<p class="parent-historical-notes">${escapeHist(summary.notes)}</p>` : ""}
      ${
        subjectRows.length
          ? `<div class="parent-table-container">
              <table>
                <thead>
                  <tr>
                    <th>Subject</th>
                    <th>Score</th>
                    <th>Maximum</th>
                    <th>Percentage</th>
                    <th>Remarks</th>
                  </tr>
                </thead>
                <tbody>${tableRowsHtml}</tbody>
              </table>
            </div>`
          : '<p class="parent-empty">No subject results were recorded for this period.</p>'
      }
    </article>
  `;
}
