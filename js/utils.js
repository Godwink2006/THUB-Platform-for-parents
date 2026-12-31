const THUB_THEME_STORAGE_KEY = "tHubTheme";

function applySavedAppTheme() {
  const savedTheme =
    localStorage.getItem(THUB_THEME_STORAGE_KEY) ||
    localStorage.getItem("tHubDashboardTheme") ||
    "light";
  const isDark = savedTheme === "dark";
  document.body.classList.toggle("app-dark", isDark);

  const toggle = document.getElementById("dashboardThemeToggle");
  if (toggle) {
    toggle.classList.add("app-theme-toggle");
  }

  const updateToggle = (dark) => {
    const label = dark ? "Switch to light mode" : "Switch to dark mode";
    toggle.setAttribute("aria-pressed", String(dark));
    toggle.setAttribute("aria-checked", String(dark));
    toggle.setAttribute("aria-label", label);
    toggle.title = label;
    toggle.classList.toggle("is-dark", dark);
  };

  if (toggle) updateToggle(isDark);
  window.setAppTheme = (theme) => {
    const dark = theme === true || theme === "dark";
    localStorage.setItem(THUB_THEME_STORAGE_KEY, dark ? "dark" : "light");
    document.body.classList.toggle("app-dark", dark);
    document.querySelectorAll(".app-theme-toggle").forEach((themeToggle) => {
      themeToggle.setAttribute("aria-pressed", String(dark));
      themeToggle.setAttribute("aria-checked", String(dark));
      const label = dark ? "Switch to light mode" : "Switch to dark mode";
      themeToggle.setAttribute("aria-label", label);
      themeToggle.title = label;
      themeToggle.classList.toggle("is-dark", dark);
    });
  };
  if (toggle && !toggle.dataset.themeBound) {
    toggle.dataset.themeBound = "true";
    toggle.addEventListener("click", () => {
      const dark = !document.body.classList.contains("app-dark");
      window.setAppTheme(dark);
    });
  }
}

window.applySavedAppTheme = applySavedAppTheme;

function ensureAppThemeStylesheet() {
  if (
    document.querySelector('link[data-app-theme="true"]') ||
    document.querySelector('link[href="/css/app-theme.css"]')
  ) return;
  const themeStylesheet = document.createElement("link");
  themeStylesheet.rel = "stylesheet";
  themeStylesheet.href = "/css/app-theme.css";
  themeStylesheet.dataset.appTheme = "true";
  document.head.append(themeStylesheet);
}

if (isLoginPage()) {
  document.body.classList.remove("app-dark");
  document.querySelectorAll(".app-theme-toggle").forEach((toggle) => {
    toggle.remove();
  });
} else {
  ensureAppThemeStylesheet();
  applySavedAppTheme();
}

window.formatSchoolMoney = function (amount, currencyCode) {
  const numericAmount = Number(amount);
  if (!Number.isFinite(numericAmount)) return "—";

  const normalizedCode = String(currencyCode || "").trim().toUpperCase();
  const currencyLabel =
    normalizedCode === "LRD" || normalizedCode === "LD"
      ? "LD"
      : normalizedCode === "USD"
        ? "USD"
        : "Currency not set";
  const formattedAmount = numericAmount.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  return `${currencyLabel} ${formattedAmount}`;
};

window.getParentMessageSendError = function (error) {
  const message = String(error?.message || error || "").trim();
  const normalized = message.toLowerCase();

  if (normalized.includes("active student link") && normalized.includes("standard")) {
    return "You can send a message when your student is actively linked to your account and the school has a Standard or higher plan. Please contact the school if you think this is a mistake.";
  }
  if (normalized.includes("school is not active")) {
    return "Messaging is unavailable because the school account is inactive. Please contact the school administrator.";
  }
  if (normalized.includes("row-level security") || normalized.includes("not allowed to upload")) {
    return "The attachment could not be uploaded. Check that the student is actively linked and the school has parent messaging enabled, then try again.";
  }
  if (normalized.includes("only send a message as your own parent account")) {
    return "Please sign in to your own parent account before sending a message.";
  }

  return message || "Could not send the message. Please try again.";
};

function renderNavigation(userRole) {
  const isAdmin = userRole === "admin";
  const isAccountant = userRole === "accountant";
  const isTeacher = userRole === "teacher";
  const isStudent = userRole === "student";
  const isLibrarian = userRole === "librarian";

  if (isAdmin || isStudent || isTeacher || isAccountant) {
    document.querySelectorAll(".exclude-librarian").forEach((el) => {
      el.style.setProperty("display", "list-item", "important");
    });
  }

  if (isAdmin || isLibrarian) {
    document.querySelectorAll(".admin-librarian-only").forEach((el) => {
      el.style.setProperty("display", "list-item", "important");
    });
  }

  if (isAdmin) {
    document.querySelectorAll(".admin-only").forEach((el) => {
      el.style.setProperty("display", "list-item", "important");
    });
  }

  if (isAdmin || isAccountant) {
    document.querySelectorAll(".admin-accountant-only").forEach((el) => {
      el.style.setProperty("display", "list-item", "important");
    });
  }

  if (isAdmin || isTeacher) {
    document.querySelectorAll(".admin-teacher-only").forEach((el) => {
      el.style.setProperty("display", "list-item", "important");
    });
  }

  if (isTeacher) {
    document.querySelectorAll(".teacher-only").forEach((el) => {
      el.style.setProperty("display", "list-item", "important");
    });
  }

  if (isStudent) {
    document.querySelectorAll(".student-only").forEach((el) => {
      el.style.setProperty("display", "list-item", "important");
    });
  }

  if (isTeacher || isStudent) {
    document.querySelectorAll(".teacher-student-only").forEach((el) => {
      el.style.setProperty("display", "list-item", "important");
    });
  }
}

const ADMIN_ONLY_PAGES = [
  "subjects.html",
  "department.html",
  "academic-year.html",
  "structures.html",
  "classes.html",
  "audit-logs.html",
  "periods.html",
  "assessments.html",
  "semester.html",
  "system-users.html",
  "teacher-assignment.html",
  "teachers.html",
  "timetable.html",
];

const ADMIN_ACCOUNTANT_PAGES = [
  "finance.html",
  "enrollment.html",
];

const PARENT_ONLY_PAGES = [
  "parent-dashboard.html",
  "parent-academics.html",
  "parent-announcements.html",
  "parent-messages.html",
  "parent-message-attendance.html",
  "parent-message-grades.html",
  "parent-message-fees.html",
  "parent-message-library.html",
  "parent-records.html",
  "parent-notifications.html",
  "parent-settings.html",
  "my-profile.html",
];

const ADMIN_TEACHER_PAGES = [
  "attendance.html",
  "grades.html",
  "student-report-cards.html",
];

const TEACHER_ONLY_PAGES = ["my-assignments.html"];

const STUDENT_ONLY_PAGES = ["my-attendance.html"];

const TEACHER_STUDENT_ONLY_PAGES = ["my-timetable.html"];

const TEACHER_LIBRARIAN_ONLY_PAGES = ["library.html"];

const EXCLUDE_LIBRARIAN_PAGE = ["academics.html"];

window.DEFAULT_PROFILE_AVATAR =
  "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 128 128' width='128' height='128'><circle cx='64' cy='64' r='64' fill='%23E4E6EB'/><circle cx='64' cy='46' r='22' fill='%23B0B3B8'/><path d='M24 112c0-22 18-40 40-40s40 18 40 40' fill='%23B0B3B8'/></svg>";

function isLoginPage() {
  const path = window.location.pathname.toLowerCase();
  return (
    path.endsWith("/index.html") ||
    path.endsWith("index.html") ||
    path === "/" ||
    path === "" ||
    path.endsWith("/login.html")
  );
}

let bodyScrollLockedByModal = false;
let bodyOverflowBeforeModalLock = "";

const MODAL_CONTAINER_SELECTOR =
  '[class*="modal"], [class*="Modal"], [id*="modal"], [id*="Modal"], [role="dialog"], dialog[open]';

function hasVisibleModal() {
  if (!document.body) return false;

  if (
    document.body.classList.contains("modal-open") ||
    document.body.classList.contains("settings-modal-open")
  ) {
    return true;
  }

  return Array.from(
    document.body.querySelectorAll(MODAL_CONTAINER_SELECTOR),
  ).some((modal) => {
    if (modal === document.body || modal.hidden) return false;
    if (modal.getAttribute("aria-hidden") === "true") return false;

    const isDialogElement =
      modal.tagName?.toLowerCase() === "dialog" ||
      modal.getAttribute("role") === "dialog";
    let element = modal;
    let position = "";
    while (element && element !== document.body) {
      const style = window.getComputedStyle(element);
      if (style.display === "none" || style.visibility === "hidden") {
        return false;
      }
      if (element === modal) position = style.position;
      element = element.parentElement;
    }

    return isDialogElement || position === "fixed";
  });
}

function syncBodyScrollLock(forceLock = false) {
  if (!document.body) return;

  const shouldLock = forceLock || hasVisibleModal();
  if (shouldLock) {
    if (!bodyScrollLockedByModal) {
      bodyOverflowBeforeModalLock =
        document.body.style.overflow === "hidden"
          ? ""
          : document.body.style.overflow;
      bodyScrollLockedByModal = true;
    }
    document.body.style.overflow = "hidden";
    return;
  }

  if (bodyScrollLockedByModal) {
    document.body.style.overflow = bodyOverflowBeforeModalLock;
    bodyOverflowBeforeModalLock = "";
    bodyScrollLockedByModal = false;
  }
}

function lockBodyScroll() {
  syncBodyScrollLock(true);
}

function unLockBodyScroll() {
  syncBodyScrollLock();
}

function observeModalScrollState() {
  if (!document.body || typeof MutationObserver === "undefined") return;

  const observer = new MutationObserver(() => syncBodyScrollLock());
  observer.observe(document.body, {
    attributes: true,
    attributeFilter: ["aria-hidden", "class", "hidden", "open", "style"],
    childList: true,
    subtree: true,
  });
  syncBodyScrollLock();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", observeModalScrollState, {
    once: true,
  });
} else {
  observeModalScrollState();
}

function showToast(message, type = "success", duration = 5000) {
  let container = document.getElementById("toastContainer");

  if (!container) {
    container = document.createElement("div");
    container.id = "toastContainer";
    container.className = "toast-container";
    document.body.appendChild(container);
  }

  const messageText = String(message);
  const existingToast = Array.from(container.children).find(
    (item) =>
      item.classList.contains(`toast-${type}`) &&
      item.textContent === messageText,
  );

  if (existingToast) {
    clearTimeout(existingToast.dismissTimer);
    existingToast.classList.add("show");
    existingToast.dismissTimer = setTimeout(() => {
      existingToast.classList.remove("show");
      existingToast.addEventListener("transitionend", () => existingToast.remove(), {
        once: true,
      });
    }, duration);
    return existingToast;
  }

  const toast = document.createElement("div");
  toast.className = `toast toast-${type}`;
  toast.textContent = messageText;

  container.appendChild(toast);

  requestAnimationFrame(() => {
    toast.classList.add("show");
  });

  toast.dismissTimer = setTimeout(() => {
    toast.classList.remove("show");
    toast.addEventListener("transitionend", () => toast.remove(), { once: true });
  }, duration);

  return toast;
}

let _authContextPromise = null;

window.getAuthContext = function (forceRefresh = false) {
  if (!forceRefresh && _authContextPromise) {
    return _authContextPromise;
  }

  _authContextPromise = (async () => {
    if (!window.supabaseClient) return null;

    try {
      const {
        data: { user },
        error: userError,
      } = await window.supabaseClient.auth.getUser();

      if (userError || !user) {
        return null;
      }

      const { data: profile, error: profileError } = await window.supabaseClient
        .from("profiles")
        .select("id, full_name, role, status, school_id")
        .eq("id", user.id)
        .maybeSingle();

      if (profileError) {
        console.warn("Could not load user profile:", profileError);
      }

      return { user, profile: profile || null };
    } catch (err) {
      console.error("Error retrieving auth context:", err);
      return null;
    }
  })();

  return _authContextPromise;
};

window.clearAuthContext = function () {
  _authContextPromise = null;
};

window.loadTransferredStudentIdentitySnapshots = async function (studentIds) {
  const ids = [...new Set((studentIds || []).filter(Boolean))];
  if (ids.length === 0) return new Map();

  const client = window.supabaseClient;
  const authContext = await window.getAuthContext();
  const schoolId = authContext?.profile?.school_id;
  if (!client || !schoolId) return new Map();

  const { data, error } = await client
    .from("student_enrollments")
    .select(
      "student_id, student_name_snapshot, student_code_snapshot, student_photo_snapshot",
    )
    .eq("school_id", schoolId)
    .in("student_id", ids)
    .not("student_name_snapshot", "is", null);

  if (error) {
    console.error("Could not load transferred student identity snapshots:", error);
    return new Map();
  }

  const snapshots = new Map();
  (data || []).forEach((row) => {
    if (!snapshots.has(row.student_id)) snapshots.set(row.student_id, row);
  });
  return snapshots;
};

function racePushCleanupTimeout(task, ms = 3500) {
  let timerId = null;
  return Promise.race([
    Promise.resolve(task),
    new Promise((resolve) => {
      timerId = setTimeout(() => resolve(null), ms);
    }),
  ]).finally(() => {
    if (timerId !== null) clearTimeout(timerId);
  });
}

window.disablePushNotificationsForCurrentUser = async function (
  client = window.supabaseClient,
) {
  const summary = { removedCount: 0, unsubscribedCount: 0 };
  if (
    typeof navigator === "undefined" ||
    !navigator.serviceWorker ||
    typeof window === "undefined" ||
    !("PushManager" in window) ||
    !client
  ) {
    return summary;
  }

  let userId = null;
  if (typeof client.auth?.getSession === "function") {
    try {
      const sessionRes = await racePushCleanupTimeout(client.auth.getSession());
      userId = sessionRes?.data?.session?.user?.id || null;
    } catch {
      userId = null;
    }
  }
  if (!userId && typeof client.auth?.getUser === "function") {
    try {
      const userRes = await racePushCleanupTimeout(client.auth.getUser());
      userId = userRes?.data?.user?.id || null;
    } catch {
      userId = null;
    }
  }
  if (!userId) {
    try {
      userId = (await racePushCleanupTimeout(window.getAuthContext?.()))?.user?.id || null;
    } catch {
      userId = null;
    }
  }

  let registrations = [];
  try {
    if (typeof navigator.serviceWorker.getRegistrations === "function") {
      registrations =
        (await racePushCleanupTimeout(navigator.serviceWorker.getRegistrations())) || [];
    }
    if (
      !registrations.length &&
      typeof navigator.serviceWorker.getRegistration === "function"
    ) {
      const single =
        (await racePushCleanupTimeout(
          navigator.serviceWorker.getRegistration("/service-worker.js"),
        )) ||
        (await racePushCleanupTimeout(navigator.serviceWorker.getRegistration()));
      if (single) registrations = [single];
    }
  } catch (err) {
    console.warn("Push notification cleanup skipped on logout:", err);
    return summary;
  }

  const subscriptions = [];
  for (const registration of registrations) {
    if (!registration?.pushManager?.getSubscription) continue;
    try {
      const subscription = await racePushCleanupTimeout(
        registration.pushManager.getSubscription(),
      );
      if (subscription?.endpoint) {
        subscriptions.push(subscription);
      }
    } catch (subErr) {
      console.warn("Could not read push subscription on logout:", subErr);
    }
  }

  if (!subscriptions.length) return summary;

  const endpoints = [
    ...new Set(subscriptions.map((item) => item.endpoint).filter(Boolean)),
  ];
  if (userId && endpoints.length && typeof client.from === "function") {
    try {
      const deleteResult = await racePushCleanupTimeout(
        client
          .from("push_subscriptions")
          .delete()
          .eq("user_id", userId)
          .in("endpoint", endpoints),
      );
      if (deleteResult?.error) {
        console.warn("Could not remove push subscription on logout:", deleteResult.error);
      } else if (deleteResult) {
        summary.removedCount = endpoints.length;
      }
    } catch (dbErr) {
      console.warn("Could not clean up push subscription on logout:", dbErr);
    }
  }

  for (const subscription of subscriptions) {
    try {
      if (typeof subscription.unsubscribe === "function") {
        const unsubscribed = await racePushCleanupTimeout(subscription.unsubscribe());
        if (unsubscribed) summary.unsubscribedCount += 1;
      }
    } catch (unsubErr) {
      console.warn("Could not unsubscribe push manager on logout:", unsubErr);
    }
  }

  return summary;
};

window.clearDevicePushSubscription = window.disablePushNotificationsForCurrentUser;

window.forceLogout = async function () {
  await window.disablePushNotificationsForCurrentUser?.(window.supabaseClient);
  window.clearAuthContext?.();
  if (window.supabaseClient) {
    try {
      await window.supabaseClient.auth.signOut();
    } catch (e) {
      console.warn("SignOut error ignored:", e);
    }
  }

  localStorage.clear();
  sessionStorage.clear();

  if (!isLoginPage()) {
    window.location.replace("/index.html");
  }
};
async function checkPageAccess() {
  const currentPage = window.location.pathname.split("/").pop();

  const isAdminOnly = ADMIN_ONLY_PAGES.includes(currentPage);
  const isAdminOrAccountantOnly = ADMIN_ACCOUNTANT_PAGES.includes(currentPage);
  const isAdminOrTeacherOnly = ADMIN_TEACHER_PAGES.includes(currentPage);
  const isTeacherOnly = TEACHER_ONLY_PAGES.includes(currentPage);
  const isStudentOnly = STUDENT_ONLY_PAGES.includes(currentPage);
  const isTeacherOrStudentOnly =
    TEACHER_STUDENT_ONLY_PAGES.includes(currentPage);
  const isAdminOrLibrarianOnly =
    TEACHER_LIBRARIAN_ONLY_PAGES.includes(currentPage);
  const isExcludeLibrarian = EXCLUDE_LIBRARIAN_PAGE.includes(currentPage);
  const isParentOnly = PARENT_ONLY_PAGES.includes(currentPage);

  const isProtectedPage =
    isAdminOnly ||
    isAdminOrAccountantOnly ||
    isAdminOrTeacherOnly ||
    isTeacherOnly ||
    isStudentOnly ||
    isAdminOrLibrarianOnly ||
    isExcludeLibrarian ||
    isParentOnly ||
    isTeacherOrStudentOnly;

  if (!isProtectedPage) {
    return;
  }

  document.documentElement.style.visibility = "hidden";

  if (!window.supabaseClient) {
    window.location.replace("/index.html?error=service_unavailable");
    return;
  }

  // These parent pages use the locally stored session for their first paint;
  // each page script verifies the user and role before loading parent data.
  if (
    [
      "parent-dashboard.html",
      "parent-announcements.html",
      "parent-notifications.html",
  "parent-settings.html",
    ].includes(currentPage)
  ) {
    try {
      const {
        data: { session },
        error,
      } = await window.supabaseClient.auth.getSession();
      document.documentElement.style.visibility = "";
      if (error || !session?.user) await window.forceLogout();
    } catch (error) {
      console.warn("Could not check the parent dashboard session:", error);
      await window.forceLogout();
    }
    return;
  }

  const authCtx = await window.getAuthContext();
  const user = authCtx?.user;
  const profile = authCtx?.profile;

  if (!user) {
    await window.forceLogout();
    return;
  }

  const accountStatus = String(profile?.status || "").trim().toLowerCase();
  if (accountStatus !== "active") {
    await window.forceLogout();
    return;
  }

  const role = profile?.role;

  if (isParentOnly && role !== "parent") {
    await window.forceLogout();
    return;
  }

  if (isAdminOnly && role !== "admin") {
    await window.forceLogout();
    return;
  }

  if (isAdminOrAccountantOnly && role !== "admin" && role !== "accountant") {
    await window.forceLogout();
    return;
  }

  if (isAdminOrLibrarianOnly && role !== "admin" && role !== "librarian") {
    await window.forceLogout();
    return;
  }

  if (isAdminOrTeacherOnly && role !== "admin" && role !== "teacher") {
    await window.forceLogout();
    return;
  }

  if (isTeacherOnly && role !== "teacher") {
    await window.forceLogout();
    return;
  }

  if (isStudentOnly && role !== "student") {
    await window.forceLogout();
    return;
  }

  if (isTeacherOrStudentOnly && role !== "teacher" && role !== "student") {
    await window.forceLogout();
    return;
  }

  if (
    isExcludeLibrarian &&
    role !== "teacher" &&
    role !== "student" &&
    role !== "admin" &&
    role !== "accountant"
  ) {
    await window.forceLogout();
    return;
  }

  document.documentElement.style.visibility = "";
}

checkPageAccess();

document.addEventListener("DOMContentLoaded", async () => {
  const menuToggle = document.getElementById("menuToggle");
  const sidebar = document.querySelector(".sidebar");
  const overlay = document.getElementById("sidebarOverlay");

  function toggleMenu() {
    sidebar.classList.toggle("active");
    overlay.classList.toggle("active");
  }

  function closeMenu() {
    sidebar.classList.remove("active");
    overlay.classList.remove("active");
  }

  if (menuToggle) menuToggle.addEventListener("click", toggleMenu);
  if (overlay) overlay.addEventListener("click", closeMenu);

  document.querySelectorAll(".menu a").forEach((link) => {
    link.addEventListener("click", closeMenu);
  });

  document.addEventListener(
    "error",
    (event) => {
      const image = event.target;
      if (
        image instanceof HTMLImageElement &&
        image.matches(
          ".student-photo, .teacher-photo, .systemUser-photo, .app-person-avatar, #profileAvatar, .view-student-photo, .view-teacher-photo",
        ) &&
        image.src !== window.DEFAULT_PROFILE_AVATAR
      ) {
        image.src = window.DEFAULT_PROFILE_AVATAR;
      }
    },
    true,
  );

  const modalIds = [
    "periodModal",
    "editPeriodModal",
    "editSystemUserModal",
    "systemUserModal",
    "editSubjectModal",
    "subjectModal",
    "structureModal",
    "editStructureModal",
    "viewStructureModal",
    "termModal",
    "editTermModal",
    "editDepartmentModal",
    "departmentModal",
    "classModal",
    "editClassModal",
    "academicYearModal",
    "editAcademicYearModal",
  ];

  document.addEventListener("click", (event) => {
    modalIds.forEach((id) => {
      const modal = document.getElementById(id);
      if (modal && event.target === modal) {
        modal.classList.remove("active");
        unLockBodyScroll();
      }
    });
  });

  if (!window.supabaseClient) return;

  await loadHeaderSchoolLogo();

  const authCtx = await window.getAuthContext();
  if (typeof renderNavigation === "function") {
    renderNavigation(authCtx?.profile?.role || null);
  }
  initParentAlertsNavBadge(authCtx);
});

async function loadHeaderSchoolLogo() {
  const logoImg = document.getElementById("appHeaderLogo");
  if (!logoImg || !window.supabaseClient) return;

  const DEFAULT_AVATAR =
    "https://api.dicebear.com/7.x/initials/svg?seed=School";

  try {
    const authCtx = await window.getAuthContext();
    if (!authCtx?.user) return;

    let schoolNameEl = document.querySelector(".sidebar-school-name");
    const logo = logoImg.closest(".logo");
    if (logo) {
      if (!schoolNameEl) {
        schoolNameEl = document.createElement("p");
        schoolNameEl.className = "sidebar-school-name";
        schoolNameEl.setAttribute("aria-live", "polite");
        logo.insertAdjacentElement("afterend", schoolNameEl);
      }
      schoolNameEl.textContent = "";
      schoolNameEl.hidden = true;
    }

    if (!authCtx.profile?.school_id) {
      logoImg.src = DEFAULT_AVATAR;
      return;
    }

    const { data, error } = await window.supabaseClient
      .from("schools")
      .select("school_name, logo_url")
      .eq("id", authCtx.profile.school_id)
      .maybeSingle();

    if (error) {
      console.error("Could not load the signed-in user's school:", error);
      logoImg.src = DEFAULT_AVATAR;
      return;
    }

    logoImg.src = data?.logo_url ? data.logo_url : DEFAULT_AVATAR;
    if (schoolNameEl) {
      schoolNameEl.textContent = data?.school_name || "";
      schoolNameEl.hidden = !data?.school_name;
    }
  } catch (err) {
    console.error("Unexpected error loading header logo:", err);
    logoImg.src = DEFAULT_AVATAR;
  }
}

window.addEventListener("pageshow", async (event) => {
  if (
    event.persisted ||
    (window.performance && window.performance.navigation.type === 2)
  ) {
    if (!window.supabaseClient) return;

    if (isLoginPage()) {
      document.body.classList.add("login-auth-checking");
    }

    window.clearAuthContext?.();
    const authCtx = await window.getAuthContext(true);
    const user = authCtx?.user;
    const profile = authCtx?.profile;

    if (isLoginPage()) {
      if (user) {
        if (
          String(profile?.role || "").trim().toLowerCase() === "parent" &&
          String(profile?.status || "").trim().toLowerCase() === "active"
        ) {
          window.location.replace("/html/parent-dashboard.html");
        } else {
          await window.forceLogout();
        }
        return;
      }
      document.body.classList.remove("login-auth-checking");
    }

    if (!isLoginPage() && !user) {
      await window.forceLogout();
      return;
    }

    const currentPage = window.location.pathname.split("/").pop();
    if (ADMIN_ONLY_PAGES.includes(currentPage) && profile?.role !== "admin") {
      await window.forceLogout();
    }
  }
});

(async function initPageGuard() {
  if (document.readyState === "loading") {
    await new Promise((resolve) =>
      document.addEventListener("DOMContentLoaded", resolve),
    );
  }

  const path = window.location.pathname.toLowerCase();
  const isLogin =
    path.endsWith("index.html") || path === "/" || path.endsWith("/login.html");
  const isFastParentPage = [
    "parent-dashboard.html",
    "parent-announcements.html",
    "parent-notifications.html",
  "parent-settings.html",
  ].some((page) => path.endsWith(page));

  if (!window.supabaseClient) {
    console.error("Supabase client not initialized in window.supabaseClient");
    if (!isLogin)
      window.location.replace("/index.html?error=service_unavailable");
    return;
  }

  if (!isFastParentPage) {
    const authCtx = await window.getAuthContext();
    const user = authCtx?.user;

    if (!isLogin && !user) {
      console.warn("Session expired or invalid user. Redirecting to login...");
      await window.disablePushNotificationsForCurrentUser?.(window.supabaseClient);
      await window.supabaseClient.auth.signOut();
      window.clearAuthContext?.();
      localStorage.clear();
      sessionStorage.clear();
      window.location.replace("/index.html");
      return;
    }
  }

  window.supabaseClient.auth.onAuthStateChange(async (event, session) => {
    if ((event === "SIGNED_OUT" || !session) && !isLogin) {
      window.clearAuthContext?.();
      localStorage.clear();
      sessionStorage.clear();
      window.location.replace("/index.html");
    }
  });
})();

window.initAuthListener = async function (supabase) {
  if (!supabase) return;

  const path = window.location.pathname.toLowerCase();
  const isLogin =
    path.endsWith("index.html") || path === "/" || path.endsWith("/login.html");

  const authCtx = await window.getAuthContext();
  const user = authCtx?.user;

  if (!isLogin && !user) {
    await window.disablePushNotificationsForCurrentUser?.(supabase);
    await supabase.auth.signOut();
    window.clearAuthContext?.();
    localStorage.clear();
    sessionStorage.clear();
    window.location.replace("/index.html");
    return;
  }

  supabase.auth.onAuthStateChange(async (event, session) => {
    if ((event === "SIGNED_OUT" || !session) && !isLogin) {
      window.clearAuthContext?.();
      localStorage.clear();
      sessionStorage.clear();
      window.location.replace("/index.html");
    }
  });
};

window.escapeHTML = function (str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
};

function escapeAttribute(str) {
  if (!str) return "";
  return String(str)
    .replace(/\\/g, "\\\\")
    .replace(/'/g, "\\'")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}
document.addEventListener("DOMContentLoaded", () => {
  if (window.supabaseClient?.auth) {
    window.supabaseClient.auth.onAuthStateChange(async (event, session) => {
      const isLoginPage =
        window.location.pathname.endsWith("index.html") ||
        window.location.pathname === "/";
      if (isLoginPage) return;

      if (session?.user) {
        const { data: profile, error } = await window.supabaseClient
          .from("profiles")
          .select("status")
          .eq("id", session.user.id)
          .maybeSingle();

        if (error || !profile || profile.status !== "active") {
          await window.disablePushNotificationsForCurrentUser?.(window.supabaseClient);
          await window.supabaseClient.auth.signOut();
          localStorage.clear();
          sessionStorage.clear();
          window.location.replace("/index.html?error=account_disabled");
        }
      }
    });
  }
});

async function logActivity(
  schoolId,
  description,
  color,
  targetAudience = "Everyone",
) {
  const { error } = await window.supabaseClient
    .from("recent_activities")
    .insert([
      {
        school_id: schoolId,
        message: description,
        dot_color: color,
        target_audience: targetAudience,
      },
    ]);

  if (error) console.error("Error logging activity:", error);
}

async function loadRecentActivities(schoolId) {
  const listContainer = document.getElementById("recentActivitiesList");
  if (!listContainer) return;

  try {
    const { data: activities, error } = await window.supabaseClient
      .from("recent_activities")
      .select("message, dot_color, created_at")
      .eq("school_id", schoolId)
      .order("created_at", { ascending: false })
      .limit(5);

    if (!error && activities && activities.length > 0) {
      listContainer.innerHTML = activities
        .map(
          (act) => `
  <li>
  <i class="fas fa-bullhorn fa-2x dashboard-icon ${/^(green|blue|red|yellow|orange)$/.test(act.dot_color) ? act.dot_color : "green"}"></i>
  ${escapeHTML(act.message || "")}
</li>
      `,
        )
        .join("");
    } else {
      listContainer.innerHTML = `
        <div class="empty-state">
          <i class="fas fa-bullhorn fa-10x"></i>
          <p>No recent activities found</p>
        </div>
      `;
    }
  } catch (err) {
    console.error("Error loading recent activities:", err);
  }
}

async function subscribeToRecentActivities(schoolId, userRole) {
  const existingChannel = window.supabaseClient
    .getChannels()
    .find((c) => c.topic === "realtime:public:recent_activities");

  if (existingChannel) {
    await window.supabaseClient.removeChannel(existingChannel);
  }

  window.supabaseClient
    .channel("public:recent_activities")
    .on(
      "postgres_changes",
      {
        event: "INSERT",
        schema: "public",
        table: "recent_activities",
        filter: `school_id=eq.${schoolId}`,
      },
      (payload) => {
        const activity = payload.new;
        const targetAudience = activity.target_audience || "Everyone";

        const allowedAudiences = targetAudience.split(",").map((a) => a.trim());

        if (
          allowedAudiences.includes("Everyone") ||
          allowedAudiences.includes("All") ||
          allowedAudiences.includes(userRole)
        ) {
          prependActivityToUI(activity);
        }
      },
    )
    .subscribe();
}

function getAssessmentPeriodNumber(name) {
  const value = String(name || "").trim().toLowerCase();
  const wordNumbers = {
    first: 1,
    one: 1,
    second: 2,
    two: 2,
    third: 3,
    three: 3,
    fourth: 4,
    four: 4,
    fifth: 5,
    five: 5,
    sixth: 6,
    six: 6,
  };
  const match =
    value.match(/\bperiod\s*(\d+|first|one|second|two|third|three|fourth|four|fifth|five|sixth|six)\b/) ||
    value.match(/\b(\d+)(?:st|nd|rd|th)?\s*period\b/) ||
    value.match(/\b(first|one|second|two|third|three|fourth|four|fifth|five|sixth|six)\s+period\b/);
  if (!match) return null;

  const token = match[1] ?? match[0].match(/\d+|first|one|second|two|third|three|fourth|four|fifth|five|sixth|six/)?.[0];
  const number = /^\d+$/.test(token) ? Number(token) : wordNumbers[token];
  return Number.isInteger(number) ? number : null;
}

function getAssessmentPeriodKey(name) {
  const number = getAssessmentPeriodNumber(name);
  if (number !== null) return `period-${number}`;
  return `name-${String(name || "").trim().toLocaleLowerCase()}`;
}

function getAssessmentPeriodLabel(name) {
  const number = getAssessmentPeriodNumber(name);
  if (number === null) return String(name || "Assessment period");
  const suffix =
    number % 100 >= 11 && number % 100 <= 13
      ? "th"
      : { 1: "st", 2: "nd", 3: "rd" }[number % 10] || "th";
  return `${number}${suffix} Period`;
}

function groupAssessmentPeriods(assessments) {
  const groups = new Map();
  (assessments || []).forEach((assessment) => {
    if (!assessment?.id || !assessment?.name) return;
    const number = getAssessmentPeriodNumber(assessment.name);
    if (number !== null && (number < 1 || number > 6)) return;

    const key = getAssessmentPeriodKey(assessment.name);
    const group = groups.get(key) || {
      key,
      number,
      label: getAssessmentPeriodLabel(assessment.name),
      ids: [],
    };
    const id = String(assessment.id);
    if (!group.ids.includes(id)) group.ids.push(id);
    groups.set(key, group);
  });

  return [...groups.values()]
    .sort((a, b) => {
      if (a.number !== null && b.number !== null) return a.number - b.number;
      if (a.number !== null) return -1;
      if (b.number !== null) return 1;
      return a.label.localeCompare(b.label, undefined, { sensitivity: "base" });
    })
    .slice(0, 6);
}

function setAssessmentPeriodOptions(
  select,
  assessments,
  placeholder,
  placeholderValue = "",
) {
  if (!select) return;
  const previousValue = select.value;
  select.replaceChildren(new Option(placeholder, placeholderValue));
  groupAssessmentPeriods(assessments).forEach((group) => {
    select.add(new Option(group.label, JSON.stringify(group.ids)));
  });
  if ([...select.options].some((option) => option.value === previousValue)) {
    select.value = previousValue;
  }
}

function parseAssessmentPeriodIds(value) {
  if (!value) return [];
  try {
    const ids = JSON.parse(value);
    return Array.isArray(ids) ? ids.map(String) : [String(value)];
  } catch {
    return [String(value)];
  }
}

const AUTH_WELCOME_STARTED_AT_KEY = "tHubAuthWelcomeStartedAt";
let authWelcomeCompletionPromise = null;

window.beginAuthWelcome = function () {
  window.clearAuthWelcome();
  try {
    if (!sessionStorage.getItem(AUTH_WELCOME_STARTED_AT_KEY)) {
      sessionStorage.removeItem(AUTH_WELCOME_STARTED_AT_KEY);
    }
  } catch (error) {
    console.warn("Could not record the welcome screen start time:", error);
  }
};

window.clearAuthWelcome = function () {
  document.documentElement.classList.remove("auth-welcome-open");
  try {
    sessionStorage.removeItem(AUTH_WELCOME_STARTED_AT_KEY);
  } catch (error) {
    console.warn("Could not clear the welcome screen start time:", error);
  }
};

window.completeAuthWelcome = function () {
  if (authWelcomeCompletionPromise) return authWelcomeCompletionPromise;

  let startedAt = 0;
  try {
    startedAt = Number(sessionStorage.getItem(AUTH_WELCOME_STARTED_AT_KEY)) || 0;
  } catch (error) {
    console.warn("Could not read the welcome screen start time:", error);
  }
  if (!startedAt) return Promise.resolve();

  const remainingMs = 0;
  authWelcomeCompletionPromise = new Promise((resolve) => {
    window.setTimeout(resolve, remainingMs);
  }).finally(() => {
    window.clearAuthWelcome();
    authWelcomeCompletionPromise = null;
  });
  return authWelcomeCompletionPromise;
};

function prependActivityToUI(activity) {
  const listContainer = document.getElementById("recentActivitiesList");
  if (!listContainer) return;

  if (listContainer.innerHTML.includes("No recent activities")) {
    listContainer.innerHTML = "";
  }

  const li = document.createElement("li");
  li.innerHTML = `
    <span class="dashboard-dot ${/^(green|blue|red|yellow|orange)$/.test(activity.dot_color) ? activity.dot_color : "green"}"></span>
    ${escapeHTML(activity.message || "")}
  `;

  listContainer.prepend(li);

  const items = listContainer.getElementsByTagName("li");
  if (items.length > 5) {
    listContainer.removeChild(items[items.length - 1]);
  }
}

window.sendNotification = async function (
  schoolId,
  userId,
  title,
  message,
  type = "general",
) {
  try {
    const payload = {
      user_id: userId,
      title: title,
      message: message,
      type: type,
      is_read: false,
    };

    if (schoolId) {
      payload.school_id = schoolId;
    }

    const { data, error } = await window.supabaseClient
      .from("notifications")
      .insert([payload]);

    if (error) throw error;
    return { success: true, data };
  } catch (err) {
    console.error("Failed to send notification:", err);
    return { success: false, error: err };
  }
};

function isParentPhotoViewCandidate(image) {
  if (!(image instanceof HTMLImageElement)) return false;
  if (image.closest("a, button, dialog, .parent-photo-viewer")) return false;
  const source = image.getAttribute("src") || image.currentSrc || "";
  if (!source || /^data:image\/svg/i.test(source)) return false;
  try {
    const pathname = new URL(source, window.location.href).pathname.toLowerCase();
    if (pathname.endsWith(".svg") || pathname.includes("/icons/") || pathname.includes("flaticon.com/")) return false;
  } catch {
    return false;
  }
  return true;
}

function prepareParentPhotoForViewing(image) {
  if (!isParentPhotoViewCandidate(image)) return;
  if (image.dataset.parentPhotoView === "true") return;
  const description = image.alt?.trim() || "photo";
  image.alt = description;
  image.removeAttribute("aria-hidden");
  image.dataset.parentPhotoView = "true";
  image.dataset.noAutoIcon = "";
  image.tabIndex = 0;
  image.setAttribute("role", "button");
  image.setAttribute("aria-label", `View larger ${description}`);
}

function prepareAllParentPhotos(root = document) {
  if (root.matches?.("img")) prepareParentPhotoForViewing(root);
  root.querySelectorAll?.("img").forEach(prepareParentPhotoForViewing);
}

function openParentPhotoViewer(image) {
  let dialog = document.getElementById("parentPhotoViewer");
  if (!dialog) {
    dialog = document.createElement("dialog");
    dialog.id = "parentPhotoViewer";
    dialog.className = "parent-photo-viewer";
    dialog.setAttribute("aria-label", "Photo preview");
    dialog.innerHTML = '<button class="parent-photo-viewer-close" type="button" aria-label="Close photo preview"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button><img class="parent-photo-viewer-image" alt="" /><p class="parent-photo-viewer-caption"></p>';
    document.body.append(dialog);
    dialog.querySelector(".parent-photo-viewer-close").addEventListener("click", () => dialog.close());
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) dialog.close();
    });
  }
  const preview = dialog.querySelector(".parent-photo-viewer-image");
  const caption = dialog.querySelector(".parent-photo-viewer-caption");
  preview.src = image.currentSrc || image.src;
  preview.alt = image.alt || "Photo preview";
  caption.textContent = image.alt || "";
  if (!dialog.open) dialog.showModal();
}

function initializeParentPhotoViewer() {
  prepareAllParentPhotos();
  document.addEventListener("click", (event) => {
    const image = event.target.closest?.("img[data-parent-photo-view='true']");
    if (image) openParentPhotoViewer(image);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    const image = event.target.closest?.("img[data-parent-photo-view='true']");
    if (!image) return;
    event.preventDefault();
    openParentPhotoViewer(image);
  });
  const observer = new MutationObserver((mutations) => {
    mutations.forEach((mutation) => {
      if (mutation.type === "attributes") prepareParentPhotoForViewing(mutation.target);
      mutation.addedNodes.forEach((node) => {
        if (node.nodeType === Node.ELEMENT_NODE) prepareAllParentPhotos(node);
      });
    });
  });
  observer.observe(document.body, {
    attributes: true,
    attributeFilter: ["src", "style", "hidden"],
    childList: true,
    subtree: true,
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initializeParentPhotoViewer, { once: true });
} else {
  initializeParentPhotoViewer();
}


window.updateParentAlertsNavBadge = function (count) {
  const unread = Math.max(0, Number(count) || 0);
  document
    .querySelectorAll('.parent-bottom-nav a[href="parent-notifications.html"]')
    .forEach((link) => {
      let badge = link.querySelector(".parent-nav-badge");
      if (!badge) {
        badge = document.createElement("span");
        badge.className = "parent-nav-badge";
        badge.setAttribute("aria-hidden", "true");
        link.append(badge);
      }
      badge.textContent = unread > 99 ? "99+" : String(unread);
      badge.hidden = unread === 0;
      link.setAttribute(
        "aria-label",
        unread > 0 ? `Alerts (${unread} unread)` : "Alerts",
      );
    });
};

let _parentAlertsChannel = null;
let _parentAlertsBadgeInitialized = false;

window.refreshParentAlertsNavBadge = async function () {
  if (!window.supabaseClient) return;
  try {
    const authCtx = await window.getAuthContext();
    const user = authCtx?.user;
    if (
      !user ||
      String(authCtx?.profile?.role || "").toLowerCase() !== "parent"
    ) {
      return;
    }
    const { count, error } = await window.supabaseClient
      .from("notifications")
      .select("id", { count: "exact", head: true })
      .eq("user_id", user.id)
      .eq("is_read", false);
    if (!error && typeof count === "number") {
      window.updateParentAlertsNavBadge(count);
    }
  } catch (err) {
    console.warn("Could not refresh parent alerts badge:", err);
  }
};

function initParentAlertsNavBadge(authCtx) {
  const hasAlertsLink = document.querySelector(
    '.parent-bottom-nav a[href="parent-notifications.html"]',
  );
  if (!hasAlertsLink || !window.supabaseClient) return;
  const user = authCtx?.user;
  if (
    !user ||
    String(authCtx?.profile?.role || "").toLowerCase() !== "parent"
  ) {
    return;
  }

  void window.refreshParentAlertsNavBadge();

  if (_parentAlertsBadgeInitialized) return;
  _parentAlertsBadgeInitialized = true;

  if (typeof window.supabaseClient.channel === "function") {
    _parentAlertsChannel = window.supabaseClient
      .channel(`parent-alerts-badge:${user.id}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "notifications",
          filter: `user_id=eq.${user.id}`,
        },
        () => {
          void window.refreshParentAlertsNavBadge();
        },
      )
      .subscribe();
  }

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      void window.refreshParentAlertsNavBadge();
    }
  });
}

(() => {
  const DEFAULT_PLATFORM_CONFIG = Object.freeze({
    platform_name: "T-HUB Platform",
    support_email: "",
    support_phone: "",
    billing_email: "",
    support_hours: "",
    default_school_plan: "trial",
    default_trial_days: 30,
    renewal_warning_days: 14,
    grace_period_days: 3,
    auto_deactivate_expired_schools: true,
    feedback_submissions_enabled: true,
    default_max_upload_mb: 10,
    legal_notice_version: "2026.1",
    platform_banner_enabled: false,
    platform_banner_tone: "info",
    platform_banner_title: "",
    platform_banner_message: "",
  });

  let cachedConfig = null;
  let pendingConfigPromise = null;

  function clampInt(value, fallback, min, max) {
    const parsed = Number.parseInt(value, 10);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.min(max, Math.max(min, parsed));
  }

  function normalizePlatformConfig(raw) {
    const row =
      raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
    const toneRaw = String(row.platform_banner_tone || "").trim().toLowerCase();
    const tone = ["info", "warning", "critical"].includes(toneRaw) ? toneRaw : "info";
    return {
      platform_name:
        String(row.platform_name || "").trim() || DEFAULT_PLATFORM_CONFIG.platform_name,
      support_email: String(row.support_email || "").trim(),
      support_phone: String(row.support_phone || "").trim(),
      billing_email: String(row.billing_email || "").trim(),
      support_hours: String(row.support_hours || "").trim(),
      default_school_plan:
        String(row.default_school_plan || "").trim().toLowerCase() ||
        DEFAULT_PLATFORM_CONFIG.default_school_plan,
      default_trial_days: clampInt(row.default_trial_days, 30, 1, 365),
      renewal_warning_days: clampInt(row.renewal_warning_days, 14, 1, 90),
      grace_period_days: clampInt(row.grace_period_days, 3, 0, 60),
      auto_deactivate_expired_schools:
        row.auto_deactivate_expired_schools === undefined
          ? true
          : Boolean(row.auto_deactivate_expired_schools),
      feedback_submissions_enabled:
        row.feedback_submissions_enabled === undefined
          ? true
          : Boolean(row.feedback_submissions_enabled),
      default_max_upload_mb: clampInt(row.default_max_upload_mb, 10, 1, 50),
      legal_notice_version:
        String(row.legal_notice_version || "").trim() ||
        DEFAULT_PLATFORM_CONFIG.legal_notice_version,
      platform_banner_enabled: Boolean(row.platform_banner_enabled),
      platform_banner_tone: tone,
      platform_banner_title: String(row.platform_banner_title || "").trim(),
      platform_banner_message: String(row.platform_banner_message || "").trim(),
    };
  }

  function isConfigObject(candidate) {
    return Boolean(
      candidate &&
        typeof candidate === "object" &&
        !Array.isArray(candidate) &&
        ("platform_name" in candidate ||
          "support_email" in candidate ||
          "renewal_warning_days" in candidate ||
          "grace_period_days" in candidate ||
          "feedback_submissions_enabled" in candidate ||
          "default_max_upload_mb" in candidate ||
          "platform_banner_enabled" in candidate),
    );
  }

  window.getPlatformRuntimeConfig = async function getPlatformRuntimeConfig({
    forceRefresh = false,
  } = {}) {
    if (!forceRefresh && cachedConfig) return cachedConfig;
    if (!forceRefresh && pendingConfigPromise) return pendingConfigPromise;

    const load = async () => {
      const client = window.supabaseClient;
      if (!client) return normalizePlatformConfig(null);

      try {
        if (typeof client.rpc === "function") {
          const { data, error } = await client.rpc("get_platform_runtime_config");
          if (!error && isConfigObject(data)) {
            cachedConfig = normalizePlatformConfig(data);
            return cachedConfig;
          }
        }
      } catch (_err) {
        // Fallback below when RPC is unavailable.
      }

      try {
        if (typeof client.from === "function") {
          const { data, error } = await client
            .from("cp_platform_settings")
            .select("*")
            .eq("id", "global")
            .maybeSingle();
          if (!error && isConfigObject(data)) {
            cachedConfig = normalizePlatformConfig(data);
            return cachedConfig;
          }
        }
      } catch (_err) {
        // Safe default.
      }

      return normalizePlatformConfig(cachedConfig);
    };

    try {
      pendingConfigPromise = load();
      return await pendingConfigPromise;
    } finally {
      pendingConfigPromise = null;
    }
  };

  window.getParentAttachmentMaxBytes = async function getParentAttachmentMaxBytes(
    fallbackMb = 10,
  ) {
    const cfg = await window.getPlatformRuntimeConfig();
    const mb = clampInt(cfg?.default_max_upload_mb, fallbackMb, 1, 50);
    return {
      maxMb: mb,
      maxBytes: mb * 1024 * 1024,
      maxCompressedPhotoBytes: Math.min(1.5 * 1024 * 1024, mb * 1024 * 1024),
    };
  };

  function renderBannerNode(cfg, { toneOverride, titleOverride, messageOverride, id }) {
    const existing = document.getElementById(id);
    if (existing) existing.remove();

    const tone = toneOverride || cfg.platform_banner_tone || "info";
    const title = titleOverride ?? cfg.platform_banner_title;
    const message = messageOverride ?? cfg.platform_banner_message;
    if (!title && !message) return;

    const dismissKey = `thub_banner_dismissed_${id}_${tone}_${title}_${message}`;
    try {
      if (id === "thubGlobalBanner" && window.sessionStorage?.getItem(dismissKey) === "1") {
        return;
      }
    } catch (_err) {
      // Ignore storage failures.
    }

    const host =
      document.querySelector(".main-content") ||
      document.querySelector("main") ||
      document.querySelector(".dashboard-container") ||
      document.body;
    if (!host || typeof document.createElement !== "function") return;

    const banner = document.createElement("div");
    banner.id = id;
    banner.className = `thub-runtime-banner thub-runtime-banner--${tone}`;
    banner.setAttribute("role", tone === "critical" ? "alert" : "status");

    const main = document.createElement("div");
    main.className = "thub-runtime-banner-main";

    const icon = document.createElement("i");
    const iconMap = {
      info: "fa-solid fa-bullhorn",
      warning: "fa-solid fa-triangle-exclamation",
      critical: "fa-solid fa-circle-exclamation",
    };
    icon.className = `${iconMap[tone] || iconMap.info} thub-runtime-banner-icon`;
    icon.setAttribute("aria-hidden", "true");
    main.appendChild(icon);

    const copy = document.createElement("div");
    copy.className = "thub-runtime-banner-copy";
    if (title) {
      const strong = document.createElement("strong");
      strong.textContent = title;
      copy.appendChild(strong);
    }
    if (message) {
      const bodySpan = document.createElement("span");
      bodySpan.textContent = message;
      copy.appendChild(bodySpan);
    }
    main.appendChild(copy);
    banner.appendChild(main);

    if (id === "thubGlobalBanner") {
      const closeBtn = document.createElement("button");
      closeBtn.type = "button";
      closeBtn.className = "thub-runtime-banner-close";
      closeBtn.setAttribute("aria-label", "Dismiss announcement");
      const closeIcon = document.createElement("i");
      closeIcon.className = "fa-solid fa-xmark";
      closeIcon.setAttribute("aria-hidden", "true");
      closeBtn.appendChild(closeIcon);
      closeBtn.addEventListener("click", () => {
        try {
          window.sessionStorage?.setItem(dismissKey, "1");
        } catch (_err) {
          // Ignore storage failures.
        }
        banner.remove();
      });
      banner.appendChild(closeBtn);
    }

    if (typeof host.prepend === "function") {
      host.prepend(banner);
    } else if (typeof host.appendChild === "function") {
      host.appendChild(banner);
    }
  }

  window.refreshPlatformRuntimeUi = async function refreshPlatformRuntimeUi(options = {}) {
    const cfg = await window.getPlatformRuntimeConfig(options);
    if (typeof document === "undefined") return cfg;

    document.querySelectorAll?.("[data-platform-name]")?.forEach((el) => {
      el.textContent = cfg.platform_name;
    });
    if (document.title) {
      document.title = document.title.replace(
        /T-HUB(?:\s+(?:Platform|HSMS|HSMH))?/gi,
        cfg.platform_name,
      );
    }
    const appleTitleMeta = document.querySelector?.(
      'meta[name="apple-mobile-web-app-title"]',
    );
    if (appleTitleMeta) {
      appleTitleMeta.setAttribute("content", cfg.platform_name);
    }
    document.querySelectorAll?.("[data-max-upload-mb-label]")?.forEach((el) => {
      el.textContent = `${cfg.default_max_upload_mb} MB`;
    });

    if (cfg.platform_banner_enabled && (cfg.platform_banner_title || cfg.platform_banner_message)) {
      renderBannerNode(cfg, { id: "thubGlobalBanner" });
    } else {
      document.getElementById?.("thubGlobalBanner")?.remove();
    }

    return cfg;
  };

  if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
    document.addEventListener("DOMContentLoaded", () => {
      void window.refreshPlatformRuntimeUi?.();
    });
  }
})();
