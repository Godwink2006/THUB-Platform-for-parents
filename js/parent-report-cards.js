document.addEventListener("DOMContentLoaded", loadParentReports);

async function loadParentReports() {
  const select = document.getElementById("parentReportSelect");
  const print = document.getElementById("parentReportPrint");
  const status = document.getElementById("parentReportStatus");
  const content = document.getElementById("parentReportContent");
  const client = window.supabaseClient;
  try {
    if (!client) throw new Error("Reports are temporarily unavailable.");
    const ctx = typeof window.getAuthContext === "function" ? await window.getAuthContext() : null;
    let user = ctx?.user;
    let profile = ctx?.profile;
    if (!user) {
      const result = await client.auth.getUser();
      if (result.error || !result.data?.user) {
        window.location.replace("/index.html");
        return;
      }
      user = result.data.user;
    }
    if (!profile) {
      const result = await client.from("profiles").select("role,status").eq("id", user.id).single();
      if (result.error) throw result.error;
      profile = result.data;
    }
    if (String(profile?.role).toLowerCase() !== "parent" || String(profile?.status).toLowerCase() !== "active") {
      window.location.replace("/index.html");
      return;
    }
    const studentId = sessionStorage.getItem("tHubParentSelectedStudentId");
    if (!studentId) {
      select.replaceChildren(new Option("No student selected", ""));
      status.textContent = "Choose a student on the dashboard first.";
      return;
    }
    const link = await client.from("parent_student_links").select("student_id,school_id")
      .eq("parent_user_id", user.id).eq("student_id", studentId).eq("status", "active").maybeSingle();
    if (link.error) throw link.error;
    if (!link.data) {
      select.replaceChildren(new Option("Student unavailable", ""));
      status.textContent = "This student is unavailable. Return to the dashboard to choose a student.";
      return;
    }
    const result = await client.from("student_report_cards")
      .select("id,report_type,report_data,scope_key,academic_year_id,version,sent_at")
      .eq("school_id", link.data.school_id).eq("student_id", studentId)
      .order("sent_at", { ascending: false })
      .order("version", { ascending: false });
    if (result.error) throw result.error;
    const reports = result.data || [];
    if (!reports.length) {
      select.replaceChildren(new Option("No reports sent", ""));
      status.textContent = "The school has not sent any report cards or grade sheets for this student yet.";
      return;
    }
    const list = document.getElementById("parentReportList");
    const heading = document.getElementById("parentReportPreviewHeading");
    const versionPicker = document.getElementById("parentReportVersionPicker");
    const versionSelect = document.getElementById("parentReportVersion");
    const filters = Array.from(document.querySelectorAll("[data-report-filter]"));
    let filter = "all";
    const parseSentMs = (value) => {
      const ms = value ? Date.parse(value) : NaN;
      return Number.isFinite(ms) ? ms : -Infinity;
    };
    const compareReportRecency = (a, b) => {
      const sentA = parseSentMs(a?.sent_at);
      const sentB = parseSentMs(b?.sent_at);
      if (sentA !== sentB) return sentB > sentA ? 1 : -1;
      const versionDiff = (Number(b?.version) || 0) - (Number(a?.version) || 0);
      if (versionDiff !== 0) return versionDiff;
      return String(b?.report_data?.period?.year_label || "").localeCompare(
        String(a?.report_data?.period?.year_label || ""),
        undefined,
        { numeric: true, sensitivity: "base" },
      );
    };
    const rawReportGroups = new Map();
    for (const report of reports) {
      const period = report.report_data?.period || {};
      const scope = JSON.stringify([report.academic_year_id, report.scope_key || [
        report.report_type, period.year_label, period.term_label, period.assessment_label
      ]]);
      if (!rawReportGroups.has(scope)) rawReportGroups.set(scope, []);
      rawReportGroups.get(scope).push(report);
    }
    for (const group of rawReportGroups.values()) {
      group.sort((a, b) => {
        const versionDiff = (Number(b?.version) || 0) - (Number(a?.version) || 0);
        if (versionDiff !== 0) return versionDiff;
        const sentA = parseSentMs(a?.sent_at);
        const sentB = parseSentMs(b?.sent_at);
        return sentA === sentB ? 0 : sentB > sentA ? 1 : -1;
      });
    }
    const reportGroups = new Map(
      [...rawReportGroups.entries()].sort(([, groupA], [, groupB]) =>
        compareReportRecency(groupA[0], groupB[0]),
      ),
    );
    const reportLabel = (report) => {
      const period = report.report_data?.period || {};
      return [
        report.report_type === "grade_sheet" ? "Grade Sheet" : "Report Card",
        period.year_label, period.term_label, period.assessment_label,
        "Version " + report.version,
        report.sent_at ? new Date(report.sent_at).toLocaleDateString() : null,
      ].filter(Boolean).join(" · ");
    };
    const renderPicker = () => {
      const visible = [...reportGroups.values()].filter((group) => filter === "all" || group[0].report_type === filter);
      select.replaceChildren(...visible.flatMap((group) => group.map((report) => new Option(reportLabel(report), report.id))));
      if (!visible.length) select.add(new Option("No reports of this type", ""));
      select.disabled = !visible.length;
      list.replaceChildren(...visible.map((group) => {
        const report = group[0];
        const button = document.createElement("button");
        button.type = "button";
        button.className = "report-list-item";
        button.dataset.reportId = report.id;
        const title = document.createElement("strong");
        title.textContent = report.report_type === "grade_sheet" ? "Grade sheet" : "Report card";
        const detail = document.createElement("span");
        detail.textContent = [report.report_data?.period?.year_label, report.report_data?.period?.term_label,
          report.report_data?.period?.assessment_label].filter(Boolean).join(" · ") || "Academic report";
        const meta = document.createElement("small");
        meta.textContent = (group.length > 1 ? group.length + " versions" : "Version " + report.version)
          + (report.sent_at ? " · " + new Date(report.sent_at).toLocaleDateString() : "");
        button.append(title, detail, meta);
        button.addEventListener("click", () => { select.value = report.id; showReport(); });
        button.dataset.reportScope = [...reportGroups.entries()].find(([, value]) => value === group)[0];
        return button;
      }));
      showReport();
    };
    const showReport = () => {
      const report = reports.find((item) => item.id === select.value);
      content.replaceChildren();
      print.disabled = true;
      heading.hidden = true;
      list.querySelectorAll("[data-report-id]").forEach((button) => {
        const active = reportGroups.get(button.dataset.reportScope)?.some((item) => item.id === select.value);
        button.classList.toggle("is-selected", active);
        button.setAttribute("aria-pressed", String(active));
      });
      if (!report?.report_data) {
        status.textContent = select.value ? "This report is unavailable." : "No reports of this type have been published.";
        return;
      }
      const group = [...reportGroups.values()].find((items) => items.some((item) => item.id === report.id)) || [];
      versionPicker.hidden = !group.length;
      versionSelect.replaceChildren(...group.map((item) => new Option(
        "Version " + item.version + (item.sent_at ? " · " + new Date(item.sent_at).toLocaleDateString() : ""), item.id
      )));
      versionSelect.value = report.id;
      content.append(window.ParentReportSnapshot.render(report.report_data));
      status.textContent = "";
      print.disabled = false;
      heading.hidden = false;
    };
    filters.forEach((button) => button.addEventListener("click", () => {
      filter = button.dataset.reportFilter;
      filters.forEach((item) => item.setAttribute("aria-pressed", String(item === button)));
      renderPicker();
    }));
    select.addEventListener("change", showReport);
    versionSelect.addEventListener("change", () => { select.value = versionSelect.value; showReport(); });
    print.addEventListener("click", () => window.print());
    renderPicker();
  } catch (error) {
    console.error("Could not load parent reports:", error);
    select.replaceChildren(new Option("Reports unavailable", ""));
    status.textContent = "Reports could not be loaded. Please try again later.";
  } finally {
    document.body.classList.remove("parent-auth-checking");
    document.querySelector(".parent-auth-loading")?.remove();
    document.documentElement.style.visibility = "";
  }
}
