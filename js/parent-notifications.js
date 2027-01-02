let parentNotificationsState = {
  userId: null,
  filter: "all",
  items: [],
};
let parentNotificationsChannel = null;
let parentNotificationsReloadTimer = null;

document.addEventListener("DOMContentLoaded", initializeParentNotifications);

async function initializeParentNotifications() {
  const list = document.getElementById("parentNotificationsList");
  const client = window.supabaseClient;
  if (!list || !client) return;

  bindNotificationToolbar(client);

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
      await window.disablePushNotificationsForCurrentUser?.(client);
      await client.auth.signOut();
      window.location.replace("/index.html");
      return;
    }

    parentNotificationsState.userId = user.id;
    await loadParentNotifications(client, user.id);
    subscribeToParentNotifications(client, user.id);
  } catch (error) {
    console.error("Could not load parent notifications:", error);
    list.setAttribute("aria-busy", "false");
    renderNotificationMessage(
      list,
      "Notifications could not be loaded right now. Refresh and try again.",
      true,
    );
  } finally {
    document.body.classList.remove("parent-auth-checking");
    document.querySelector(".parent-auth-loading")?.remove();
    document.documentElement.style.visibility = "";
  }
}

function bindNotificationToolbar(client) {
  document.querySelectorAll("[data-notif-filter]").forEach((button) => {
    button.addEventListener("click", () => {
      const nextFilter = button.dataset.notifFilter === "unread" ? "unread" : "all";
      parentNotificationsState.filter = nextFilter;
      document.querySelectorAll("[data-notif-filter]").forEach((btn) => {
        const active = btn.dataset.notifFilter === nextFilter;
        btn.classList.toggle("is-active", active);
        btn.setAttribute("aria-pressed", String(active));
      });
      renderParentNotifications(client);
    });
  });

  const markAllBtn = document.getElementById("markAllNotificationsReadBtn");
  markAllBtn?.addEventListener("click", async () => {
    const userId = parentNotificationsState.userId;
    if (!userId) return;
    const hadUnread = parentNotificationsState.items.some((item) => !item.is_read);
    markAllBtn.disabled = true;
    try {
      const { data, error } = await client
        .from("notifications")
        .update({ is_read: true })
        .eq("user_id", userId)
        .eq("is_read", false)
        .select("id");
      if (error) throw error;
      const updatedIds = new Set((data || []).map((row) => row.id));
      if (hadUnread && updatedIds.size === 0) {
        throw new Error("Unread notifications could not be marked as read.");
      }
      parentNotificationsState.items = parentNotificationsState.items.map(
        (item) => (updatedIds.has(item.id) ? { ...item, is_read: true } : item),
      );
      renderParentNotifications(client);
      if (typeof window.showToast === "function") {
        window.showToast("All notifications marked as read.", "success");
      }
    } catch (error) {
      console.error("Could not mark all notifications read:", error);
      if (typeof window.showToast === "function") {
        window.showToast(
          error?.message || "Could not update notifications. Try again.",
          "error",
        );
      }
    } finally {
      markAllBtn.disabled = false;
    }
  });

  const clearReadBtn = document.getElementById("clearReadNotificationsBtn");
  clearReadBtn?.addEventListener("click", async () => {
    const userId = parentNotificationsState.userId;
    if (!userId) return;
    const hadRead = parentNotificationsState.items.some((item) => Boolean(item.is_read));
    clearReadBtn.disabled = true;
    try {
      const { data, error } = await client
        .from("notifications")
        .delete()
        .eq("user_id", userId)
        .eq("is_read", true)
        .select("id");
      if (error) throw error;
      const deletedIds = new Set((data || []).map((row) => row.id));
      if (hadRead && deletedIds.size === 0) {
        throw new Error("Read notifications could not be cleared.");
      }
      parentNotificationsState.items = parentNotificationsState.items.filter(
        (item) => !deletedIds.has(item.id),
      );
      renderParentNotifications(client);
      if (typeof window.showToast === "function") {
        window.showToast("Read notifications cleared.", "success");
      }
    } catch (error) {
      console.error("Could not clear read notifications:", error);
      if (typeof window.showToast === "function") {
        window.showToast(
          error?.message || "Could not clear read notifications. Try again.",
          "error",
        );
      }
    } finally {
      clearReadBtn.disabled = false;
    }
  });
}

async function loadParentNotifications(client, userId) {
  const list = document.getElementById("parentNotificationsList");
  list.setAttribute("aria-busy", "true");

  const { data, error } = await client
    .from("notifications")
    .select("id, title, message, type, is_read, created_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(100);

  if (error) throw error;

  parentNotificationsState.items = data || [];
  list.setAttribute("aria-busy", "false");
  renderParentNotifications(client);
}

function renderParentNotifications(client) {
  const list = document.getElementById("parentNotificationsList");
  const unreadBadge = document.getElementById("parentNotifUnreadCount");
  const markAllBtn = document.getElementById("markAllNotificationsReadBtn");
  const clearReadBtn = document.getElementById("clearReadNotificationsBtn");
  if (!list) return;

  const items = parentNotificationsState.items || [];
  const unreadCount = items.filter((item) => !item.is_read).length;
  const readCount = items.length - unreadCount;

  if (unreadBadge) {
    unreadBadge.textContent = String(unreadCount);
    unreadBadge.hidden = unreadCount === 0;
  }
  if (typeof window.updateParentAlertsNavBadge === "function") {
    window.updateParentAlertsNavBadge(unreadCount);
  }
  if (markAllBtn) {
    markAllBtn.hidden = unreadCount === 0;
  }
  if (clearReadBtn) {
    clearReadBtn.hidden = readCount === 0;
  }

  const visible =
    parentNotificationsState.filter === "unread"
      ? items.filter((item) => !item.is_read)
      : items;

  if (!visible.length) {
    renderNotificationMessage(
      list,
      parentNotificationsState.filter === "unread"
        ? "You have no unread notifications."
        : "You have no notifications yet.",
      false,
    );
    return;
  }

  list.replaceChildren(
    ...visible.map((item) => buildNotificationCard(client, item)),
  );
}

function subscribeToParentNotifications(client, userId) {
  if (!client || !userId || typeof client.channel !== "function") return;
  if (parentNotificationsChannel) {
    void client.removeChannel(parentNotificationsChannel);
    parentNotificationsChannel = null;
  }

  parentNotificationsChannel = client
    .channel(`parent-notifications-list:${userId}`)
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "notifications",
        filter: `user_id=eq.${userId}`,
      },
      () => {
        clearTimeout(parentNotificationsReloadTimer);
        parentNotificationsReloadTimer = setTimeout(() => {
          void loadParentNotifications(client, userId).catch((err) => {
            console.warn("Could not live-refresh parent notifications:", err);
          });
        }, 150);
      },
    )
    .subscribe();

  window.addEventListener(
    "pagehide",
    () => {
      clearTimeout(parentNotificationsReloadTimer);
      if (parentNotificationsChannel) {
        void client.removeChannel(parentNotificationsChannel);
        parentNotificationsChannel = null;
      }
    },
    { once: true },
  );
}

function getNotificationMeta(type) {
  const normalized = String(type || "general")
    .trim()
    .toLowerCase();
  if (normalized === "attendance_absence_streak") {
    return {
      label: "Urgent absence",
      icon: "fa-triangle-exclamation",
      urgent: true,
      href: "parent-message-attendance.html",
      actionLabel: "Send excuse",
    };
  }
  if (normalized === "attendance_absent") {
    return {
      label: "Absence",
      icon: "fa-triangle-exclamation",
      urgent: true,
      href: "parent-records.html",
      actionLabel: "View attendance",
    };
  }
  if (normalized === "attendance_present") {
    return {
      label: "Present",
      icon: "fa-calendar-check",
      href: "parent-records.html",
      actionLabel: "View attendance",
    };
  }
  if (normalized === "library_due_alert") {
    return {
      label: "Library alert",
      icon: "fa-book-open",
      urgent: true,
      href: "parent-records.html",
      actionLabel: "View records",
    };
  }
  if (normalized === "parent_fee_due_reminder") {
    return {
      label: "Fee due reminder",
      icon: "fa-file-invoice-dollar",
      urgent: true,
      href: "parent-records.html",
      actionLabel: "View fees",
    };
  }
  if (normalized === "parent_front_desk_pickup") {
    return {
      label: "Front desk alert",
      icon: "fa-shield-halved",
      urgent: true,
      href: "parent-dashboard.html",
      actionLabel: "Open dashboard",
    };
  }
  if (normalized === "grade_sheet" || normalized.includes("report")) {
    return {
      label: normalized === "grade_sheet" ? "Grade sheet" : "Report card",
      icon: "fa-file-lines",
      href: "parent-report-cards.html",
      actionLabel: "View report cards",
    };
  }
  if (normalized.includes("grade") || normalized === "academic") {
    return {
      label: normalized === "academic" ? "Academics" : "Grades",
      icon: "fa-chart-column",
      href: "parent-records.html",
      actionLabel: "View grades",
    };
  }
  if (normalized.includes("attendance")) {
    return {
      label: "Attendance",
      icon: "fa-calendar-check",
      href: "parent-records.html",
      actionLabel: "View attendance",
    };
  }
  if (
    normalized.includes("fee") ||
    normalized.includes("payment") ||
    normalized.includes("financ")
  ) {
    return {
      label: "Fees",
      icon: "fa-wallet",
      href: "parent-records.html",
      actionLabel: "View fees",
    };
  }
  if (normalized.includes("library") || normalized.includes("book")) {
    return {
      label: "Library",
      icon: "fa-book-open",
      href: "parent-records.html",
      actionLabel: "View records",
    };
  }
  if (normalized.includes("link")) {
    return { label: "Student link", icon: "fa-user-check" };
  }
  if (normalized.includes("message")) {
    return {
      label: "Message",
      icon: "fa-message",
      href: "parent-messages.html",
      actionLabel: "Open messages",
    };
  }
  if (normalized.includes("announcement")) {
    return {
      label: "Announcement",
      icon: "fa-bullhorn",
      href: "parent-announcements.html",
      actionLabel: "View announcements",
    };
  }
  return { label: "Update", icon: "fa-bell" };
}

function formatNotificationDate(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function buildNotificationCard(client, item) {
  const meta = getNotificationMeta(item.type);
  const article = document.createElement("article");
  article.className = `parent-notification-card${item.is_read ? "" : " is-unread"}${meta.urgent ? " is-urgent" : ""}`;

  const iconWrap = document.createElement("span");
  iconWrap.className = `parent-notification-icon${meta.urgent ? " is-urgent" : ""}`;
  iconWrap.setAttribute("aria-hidden", "true");
  const icon = document.createElement("i");
  icon.className = `fa-solid ${meta.icon}`;
  iconWrap.append(icon);

  const body = document.createElement("div");
  body.className = "parent-notification-body";

  const top = document.createElement("div");
  top.className = "parent-notification-top";

  const badge = document.createElement("span");
  badge.className = `parent-notification-type${meta.urgent ? " is-urgent" : ""}`;
  badge.textContent = meta.label;
  top.append(badge);

  const dateText = formatNotificationDate(item.created_at);
  if (dateText) {
    const timeEl = document.createElement("time");
    timeEl.className = "parent-notification-time";
    timeEl.dateTime = item.created_at;
    timeEl.textContent = dateText;
    top.append(timeEl);
  }

  const title = document.createElement("h3");
  title.textContent = item.title || "Notification";

  const message = document.createElement("p");
  message.textContent = item.message || "";

  const actions = document.createElement("div");
  actions.className = "parent-notification-actions";

  if (meta.href && meta.actionLabel) {
    const targetLink = document.createElement("a");
    targetLink.href = meta.href;
    targetLink.className = "parent-notif-action-btn is-primary";
    targetLink.textContent = meta.actionLabel;
    targetLink.addEventListener("click", async (event) => {
      if (item.is_read || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) {
        return;
      }
      event.preventDefault();
      await markNotificationRead(client, item.id);
      window.location.assign(meta.href);
    });
    actions.append(targetLink);
  }

  if (!item.is_read) {
    const markReadBtn = document.createElement("button");
    markReadBtn.type = "button";
    markReadBtn.className = "parent-notif-action-btn";
    markReadBtn.textContent = "Mark read";
    markReadBtn.addEventListener("click", () =>
      markNotificationRead(client, item.id, markReadBtn),
    );
    actions.append(markReadBtn);
  }

  const deleteBtn = document.createElement("button");
  deleteBtn.type = "button";
  deleteBtn.className = "parent-notif-action-btn is-danger";
  deleteBtn.textContent = "Delete";
  deleteBtn.addEventListener("click", () =>
    deleteNotification(client, item.id, deleteBtn),
  );
  actions.append(deleteBtn);

  body.append(top, title, message, actions);
  article.append(iconWrap, body);
  return article;
}

async function markNotificationRead(client, notificationId, button) {
  const userId = parentNotificationsState.userId;
  if (!userId || !notificationId) return false;
  if (button) button.disabled = true;
  try {
    const { data, error } = await client
      .from("notifications")
      .update({ is_read: true })
      .eq("id", notificationId)
      .eq("user_id", userId)
      .select("id")
      .maybeSingle();
    if (error) throw error;
    if (!data) {
      throw new Error("This notification could not be marked as read.");
    }
    parentNotificationsState.items = parentNotificationsState.items.map(
      (item) =>
        item.id === notificationId ? { ...item, is_read: true } : item,
    );
    renderParentNotifications(client);
    return true;
  } catch (error) {
    console.error("Could not mark notification as read:", error);
    if (button) button.disabled = false;
    if (typeof window.showToast === "function") {
      window.showToast(
        error?.message || "Could not mark notification as read.",
        "error",
      );
    }
    return false;
  }
}

async function deleteNotification(client, notificationId, button) {
  const userId = parentNotificationsState.userId;
  if (!userId || !notificationId) return false;
  if (button) button.disabled = true;
  try {
    const { data, error } = await client
      .from("notifications")
      .delete()
      .eq("id", notificationId)
      .eq("user_id", userId)
      .select("id")
      .maybeSingle();
    if (error) throw error;
    if (!data) {
      throw new Error("This notification could not be deleted.");
    }
    parentNotificationsState.items = parentNotificationsState.items.filter(
      (item) => item.id !== notificationId,
    );
    renderParentNotifications(client);
    if (typeof window.showToast === "function") {
      window.showToast("Notification deleted.", "success");
    }
    return true;
  } catch (error) {
    console.error("Could not delete notification:", error);
    if (button) button.disabled = false;
    if (typeof window.showToast === "function") {
      window.showToast(
        error?.message || "Could not delete notification.",
        "error",
      );
    }
    return false;
  }
}

function renderNotificationMessage(container, text, isError = false) {
  container.replaceChildren();
  const p = document.createElement("p");
  p.className = isError ? "parent-state is-error" : "parent-state";
  p.textContent = text;
  container.append(p);
}
