const PARENT_MESSAGE_BUCKET = "parent-message-attachments";
const PARENT_SELECTED_STUDENT_KEY = "tHubParentSelectedStudentId";
const PARENT_ATTENDANCE_HISTORY_CACHE_PREFIX = "tHubParentAttendanceHistory:v2:";
const PARENT_MAX_ATTACHMENTS = 5;
const PARENT_MAX_SOURCE_PHOTO_BYTES = 25 * 1024 * 1024;
const PARENT_MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;
const PARENT_MAX_COMPRESSED_PHOTO_BYTES = 1.5 * 1024 * 1024;
const PARENT_MAX_PHOTO_DIMENSION = 1920;
const PARENT_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
let attendanceMessageUser = null;
let attendanceMessageHistory = [];
let attendanceMessageStudentsById = new Map();
let pendingAttendanceMessageDeleteId = null;

document.addEventListener("DOMContentLoaded", initializeAttendanceMessagePage);

async function initializeAttendanceMessagePage() {
  const client = window.supabaseClient;
  const studentSelect = document.getElementById("messageStudent");
  if (!client || !studentSelect) return;

  try {
    const { data: authData, error: authError } = await client.auth.getUser();
    if (authError || !authData?.user) {
      window.location.replace("/index.html");
      return;
    }
    attendanceMessageUser = authData.user;

    const { data: profile, error: profileError } = await client
      .from("profiles")
      .select("role, status")
      .eq("id", attendanceMessageUser.id)
      .single();
    if (profileError) throw profileError;
    if (String(profile?.role || "").toLowerCase() !== "parent" ||
        String(profile?.status || "").toLowerCase() !== "active") {
      await window.disablePushNotificationsForCurrentUser?.(client);
      await client.auth.signOut();
      window.location.replace("/index.html");
      return;
    }

    restoreCachedAttendanceMessageHistory();

    const { data: links, error: linksError } = await client
      .from("parent_student_links")
      .select("student_id, students:student_id(id, student_id, profiles(full_name, photo_url))")
      .eq("parent_user_id", attendanceMessageUser.id)
      .eq("status", "active");
    if (linksError) throw linksError;

    const students = (links || [])
      .map((link) => Array.isArray(link.students) ? link.students[0] : link.students)
      .filter(Boolean);
    attendanceMessageStudentsById = new Map(students.map((student) => [String(student.id), student]));
    studentSelect.replaceChildren();
    if (!students.length) {
      studentSelect.add(new Option("No linked students found", ""));
      studentSelect.disabled = true;
      setAttendanceMessageStatus("No linked students are available for this account.", true);
      setAttendancePageStatus("No linked students are available for this account.", true);
      return;
    }

    students.forEach((student) => {
      const label = student.profiles?.full_name || student.student_id || "Student";
      const studentCode = student.student_id || "ID not assigned";
      studentSelect.add(new Option(`${label} · ${studentCode}`, student.id));
    });
    const remembered = sessionStorage.getItem(PARENT_SELECTED_STUDENT_KEY);
    if (students.some((student) => String(student.id) === String(remembered))) {
      studentSelect.value = remembered;
    }
    sessionStorage.setItem(PARENT_SELECTED_STUDENT_KEY, studentSelect.value);
    studentSelect.disabled = false;
    studentSelect.addEventListener("change", () => {
      sessionStorage.setItem(PARENT_SELECTED_STUDENT_KEY, studentSelect.value);
    });

    const modal = document.getElementById("attendanceMessageModal");
    document.getElementById("openAttendanceMessageModal").addEventListener("click", () => modal.showModal());
    document.getElementById("closeAttendanceMessageModal").addEventListener("click", () => modal.close());
    document.getElementById("cancelAttendanceMessageModal").addEventListener("click", () => modal.close());
    const previewDialog = document.getElementById("parentMessageAttachmentPreview");
    document.getElementById("closeParentMessagePreview").addEventListener("click", () => previewDialog.close());
    previewDialog.addEventListener("click", (event) => {
      if (event.target === previewDialog) previewDialog.close();
    });
    document.getElementById("parentAttendanceMessageForm")
      .addEventListener("submit", submitAttendanceMessage);
    document.getElementById("attendanceMessageTypeFilter")
      .addEventListener("change", () => renderAttendanceMessageHistory(attendanceMessageHistory));
    const deleteDialog = document.getElementById("deleteAttendanceMessageDialog");
    const deleteConfirmButton = document.getElementById("confirmDeleteAttendanceMessage");
    document.getElementById("cancelDeleteAttendanceMessage").addEventListener("click", () => {
      pendingAttendanceMessageDeleteId = null;
      deleteDialog.close();
    });
    deleteDialog.addEventListener("click", (event) => {
      if (event.target === deleteDialog) {
        pendingAttendanceMessageDeleteId = null;
        deleteDialog.close();
      }
    });
    deleteDialog.addEventListener("cancel", () => {
      pendingAttendanceMessageDeleteId = null;
    });
    deleteConfirmButton.addEventListener("click", () => {
      if (pendingAttendanceMessageDeleteId) {
        deleteAttendanceMessage(pendingAttendanceMessageDeleteId, deleteConfirmButton);
      }
    });
    document.getElementById("parentAttendanceMessageHistory")
      .addEventListener("click", (event) => {
        const button = event.target.closest("[data-delete-message-id]");
        if (button) openAttendanceMessageDeleteDialog(button.dataset.deleteMessageId);
        const photoButton = event.target.closest("[data-student-photo-src]");
        if (photoButton) openParentMessagePreview(photoButton.dataset.studentPhotoSrc, photoButton.dataset.studentPhotoCaption || "Student photo");
      });
    await loadAttendanceMessageHistory();
  } catch (error) {
    console.error("Could not initialize attendance messages:", error);
    studentSelect.replaceChildren(new Option("Unable to load students", ""));
    studentSelect.disabled = true;
    setAttendanceMessageStatus("Could not load linked students. Refresh and try again.", true);
    setAttendancePageStatus("Could not load linked students. Refresh and try again.", true);
  }
}

async function submitAttendanceMessage(event) {
  event.preventDefault();
  const client = window.supabaseClient;
  const form = event.currentTarget;
  const button = document.getElementById("sendAttendanceMessage");
  const files = [...document.getElementById("attendanceMessageFiles").files];
  if (!attendanceMessageUser) return;
  if (files.length > PARENT_MAX_ATTACHMENTS) {
    setAttendanceMessageStatus("Choose no more than five files.", true);
    return;
  }

  const limitCfg = window.getParentAttachmentMaxBytes
    ? await window.getParentAttachmentMaxBytes(10)
    : { maxMb: 5, maxBytes: PARENT_MAX_DOCUMENT_BYTES };
  const maxDocBytes = limitCfg.maxBytes || PARENT_MAX_DOCUMENT_BYTES;
  const maxDocMb = limitCfg.maxMb || 5;

  const allowedTypes = new Set([
    "application/pdf", "image/jpeg", "image/png", "image/webp", "text/plain",
  ]);
  const invalidFile = files.find((file) =>
    !allowedTypes.has(file.type) || file.size < 1 ||
    (PARENT_IMAGE_TYPES.has(file.type) && file.size > Math.max(PARENT_MAX_SOURCE_PHOTO_BYTES, maxDocBytes)) ||
    (!PARENT_IMAGE_TYPES.has(file.type) && file.size > maxDocBytes),
  );
  if (invalidFile) {
    const limit = PARENT_IMAGE_TYPES.has(invalidFile.type) ? "25 MB before compression" : `${maxDocMb} MB`;
    setAttendanceMessageStatus(`${invalidFile.name} is unsupported or larger than ${limit}.`, true);
    return;
  }

  button.disabled = true;
  const photoCount = files.filter((file) => PARENT_IMAGE_TYPES.has(file.type)).length;
  button.innerHTML = `<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> ${photoCount ? "Preparing photos…" : "Sending…"}`;
  setAttendanceMessageStatus(photoCount ? "Compressing photos before upload…" : "");
  const uploadedPaths = [];

  try {
    const studentId = document.getElementById("messageStudent").value;
    if (!studentId) throw new Error("Select a student first.");
    const submission = {
      topic: document.getElementById("attendanceMessageTopic").value,
      subject: document.getElementById("attendanceMessageSubject").value.trim(),
      body: document.getElementById("attendanceMessageBody").value.trim(),
      event_date: document.getElementById("attendanceMessageDate").value,
      estimated_arrival: document.getElementById("attendanceMessageTime").value || null,
    };
    const attachmentMetadata = [];
    const preparedFiles = [];
    let preparedPhotoCount = 0;
    for (const file of files) {
      if (PARENT_IMAGE_TYPES.has(file.type)) {
        preparedPhotoCount += 1;
        setAttendanceMessageStatus(`Compressing photo ${preparedPhotoCount} of ${photoCount}…`);
        preparedFiles.push(await compressParentMessagePhoto(file));
      } else {
        preparedFiles.push(file);
      }
    }

    button.innerHTML = '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Sending…';
    setAttendanceMessageStatus("");
    for (const file of preparedFiles) {
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-100) || "attachment";
      const objectPath = `${studentId}/${attendanceMessageUser.id}/${crypto.randomUUID()}-${safeName}`;
      const { error: uploadError } = await client.storage
        .from(PARENT_MESSAGE_BUCKET)
        .upload(objectPath, file, { contentType: file.type, upsert: false });
      if (uploadError) throw uploadError;
      uploadedPaths.push(objectPath);
      attachmentMetadata.push({
        object_path: objectPath,
        file_name: file.name,
        content_type: file.type,
        size_bytes: file.size,
      });
    }

    const { data, error } = await client.rpc("submit_parent_message", {
      p_student_id: studentId,
      p_category: "attendance",
      p_subject: submission.subject,
      p_body: submission.body,
      p_event_date: submission.event_date,
      p_estimated_arrival: submission.estimated_arrival,
      p_topic: submission.topic,
      p_attachments: attachmentMetadata,
    });
    if (error) throw error;

    const result = Array.isArray(data) ? data[0] : data;
    if (result?.message_id) {
      const selectedStudent = attendanceMessageStudentsById.get(String(studentId));
      upsertCachedAttendanceMessage({
        id: result.message_id,
        student_id: studentId,
        student_name: selectedStudent?.profiles?.full_name || "Student",
        student_code: selectedStudent?.student_id || "",
        student_photo: selectedStudent?.profiles?.photo_url || "",
        ...submission,
        status: "open",
        created_at: new Date().toISOString(),
        replies: [],
        attachments: attachmentMetadata,
      });
      restoreCachedAttendanceMessageHistory();
    }

    form.reset();
    document.getElementById("messageStudent").value = studentId;
    setAttendanceMessageStatus("Message sent to the class teacher and school admin.");
    await loadAttendanceMessageHistory();
    document.getElementById("attendanceMessageModal").close();
    setAttendancePageStatus("Attendance message sent.");
  } catch (error) {
    console.error("Could not submit attendance message:", error);
    if (uploadedPaths.length) {
      await client.storage.from(PARENT_MESSAGE_BUCKET).remove(uploadedPaths);
    }
    setAttendanceMessageStatus(window.getParentMessageSendError(error), true);
  } finally {
    button.disabled = false;
    button.innerHTML = '<i class="fa-solid fa-paper-plane" aria-hidden="true"></i> Send message';
  }
}

async function compressParentMessagePhoto(file) {
  const objectUrl = URL.createObjectURL(file);
  const image = new Image();
  image.decoding = "async";

  try {
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error(`Could not read ${file.name}. Try another photo.`));
      image.src = objectUrl;
    });

    let scale = Math.min(1, PARENT_MAX_PHOTO_DIMENSION / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    let compressedBlob = null;

    for (let attempt = 0; attempt < 8; attempt += 1) {
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Photo compression is unavailable in this browser.");
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = "high";
      context.drawImage(image, 0, 0, canvas.width, canvas.height);

      const quality = Math.max(0.42, 0.82 - attempt * 0.07);
      compressedBlob = await new Promise((resolve) => {
        canvas.toBlob(resolve, "image/webp", quality);
      });
      if (!compressedBlob) throw new Error(`Could not compress ${file.name}. Try another photo.`);
      if (compressedBlob.type !== "image/webp") {
        compressedBlob = await new Promise((resolve) => {
          canvas.toBlob(resolve, "image/jpeg", quality);
        });
      }
      if (!compressedBlob) throw new Error(`Could not compress ${file.name}. Try another photo.`);
      if (compressedBlob.size <= PARENT_MAX_COMPRESSED_PHOTO_BYTES) break;
      scale *= 0.82;
    }

    if (compressedBlob.size > PARENT_MAX_COMPRESSED_PHOTO_BYTES) {
      if (file.size <= PARENT_MAX_COMPRESSED_PHOTO_BYTES) return file;
      throw new Error(`${file.name} could not be reduced below 1.5 MB. Choose a smaller photo.`);
    }
    if (compressedBlob.size >= file.size && file.size <= PARENT_MAX_COMPRESSED_PHOTO_BYTES) return file;

    const extension = compressedBlob.type === "image/webp" ? ".webp" : ".jpg";
    const baseName = file.name.replace(/\.[^.]+$/, "") || "photo";
    return new File([compressedBlob], `${baseName}${extension}`, {
      type: compressedBlob.type,
      lastModified: file.lastModified,
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function loadAttendanceMessageHistory() {
  const container = document.getElementById("parentAttendanceMessageHistory");
  if (!container || !attendanceMessageUser) return;
  const hasCachedHistory = restoreCachedAttendanceMessageHistory();
  const { data, error } = await window.supabaseClient
    .from("parent_messages")
    .select("id, student_id, topic, subject, body, event_date, status, created_at")
    .eq("sender_id", attendanceMessageUser.id)
    .eq("category", "attendance")
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) {
    if (!hasCachedHistory) container.textContent = "Your messages could not be loaded.";
    else setAttendancePageStatus("Showing saved history. It could not be refreshed right now.", true);
    return;
  }
  setAttendancePageStatus("");
  const messages = data || [];
  if (!messages.length) {
    saveAttendanceMessageHistory([]);
    renderAttendanceMessageHistory([]);
    return;
  }

  const studentIds = [...new Set(messages.map((message) => message.student_id))];
  const messageIds = messages.map((message) => message.id);
  const [studentsResult, repliesResult, attachmentsResult] = await Promise.all([
    window.supabaseClient
      .from("students")
      .select("id, student_id, profiles(full_name, photo_url)")
      .in("id", studentIds),
    window.supabaseClient.rpc("get_parent_message_replies", {
      p_message_ids: messageIds,
    }),
    window.supabaseClient
      .from("parent_message_attachments")
      .select("id, message_id, object_path, file_name, content_type, size_bytes")
      .in("message_id", messageIds),
  ]);
  const { data: students, error: studentsError } = studentsResult;
  if (studentsError) console.warn("Could not load student names for message history:", studentsError);
  if (repliesResult.error) console.warn("Could not load school replies:", repliesResult.error);
  if (attachmentsResult.error) console.warn("Could not load message attachments:", attachmentsResult.error);
  const studentNames = new Map((students || []).map((student) => [
    student.id,
    student.profiles?.full_name || student.student_id || "Student",
  ]));
  const studentsById = new Map((students || []).map((student) => [student.id, student]));
  const repliesByMessage = new Map();
  (repliesResult.data || []).forEach((reply) => {
    const group = repliesByMessage.get(reply.message_id) || [];
    group.push(reply);
    repliesByMessage.set(reply.message_id, group);
  });

  const attachments = attachmentsResult.data || [];
  let signedUrls = new Map();
  if (attachments.length) {
    const { data: signedData, error: signedError } = await window.supabaseClient.storage
      .from(PARENT_MESSAGE_BUCKET)
      .createSignedUrls(attachments.map((attachment) => attachment.object_path), 300);
    if (signedError) console.warn("Could not preview message attachments:", signedError);
    signedUrls = new Map((signedData || []).map((item) => [item.path, item.signedUrl]));
  }
  const attachmentsByMessage = new Map();
  attachments.forEach((attachment) => {
    const group = attachmentsByMessage.get(attachment.message_id) || [];
    group.push({ ...attachment, signed_url: signedUrls.get(attachment.object_path) });
    attachmentsByMessage.set(attachment.message_id, group);
  });

  const historyRows = messages.map((message) => ({
    ...message,
    student_name: studentNames.get(message.student_id) || "Student",
    student_code: studentsById.get(message.student_id)?.student_id || "",
    student_photo: studentsById.get(message.student_id)?.profiles?.photo_url || "",
    replies: repliesByMessage.get(message.id) || [],
    attachments: attachmentsByMessage.get(message.id) || [],
  }));
  saveAttendanceMessageHistory(historyRows);
  renderAttendanceMessageHistory(historyRows);
}

function renderAttendanceMessageHistory(messages) {
  const container = document.getElementById("parentAttendanceMessageHistory");
  if (!container) return;
  attendanceMessageHistory = Array.isArray(messages) ? messages : [];
  const typeFilter = document.getElementById("attendanceMessageTypeFilter")?.value || "all";
  const visibleMessages = attendanceMessageHistory.filter((message) =>
    typeFilter === "all" || message.topic === typeFilter,
  );
  if (!visibleMessages.length) {
    const emptyText = attendanceMessageHistory.length
      ? "No messages match this type."
      : "No attendance messages sent yet.";
    const empty = document.createElement("p");
    empty.className = "parent-state";
    empty.textContent = emptyText;
    container.replaceChildren(empty);
    return;
  }
  const list = document.createElement("div");
  list.className = "parent-message-history-list";
  visibleMessages.forEach((message) => {
    const item = document.createElement("article");
    item.className = "parent-message-history-item";
    item.append(renderAttendanceMessageStudentIdentity(message));
    const heading = document.createElement("strong");
    heading.textContent = message.subject;
    const details = document.createElement("span");
    const topic = message.topic === "late_arrival" ? "Expected late arrival" :
      message.topic === "absence" ? "Absence" : "Attendance question";
    const sentAt = new Date(message.created_at).toLocaleString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
    details.textContent = `${topic} · Sent ${sentAt}`;
    const body = document.createElement("p");
    body.className = "parent-message-history-body";
    body.textContent = message.body;
    const status = document.createElement("span");
    status.className = `parent-message-status is-${message.status}`;
    status.textContent = message.status === "resolved" ? "Resolved" : "Sent";
    const actions = document.createElement("div");
    actions.className = "parent-message-history-card-actions";
    actions.append(status);
    if (message.status === "open") {
      const deleteButton = document.createElement("button");
      deleteButton.type = "button";
      deleteButton.className = "parent-message-delete";
      deleteButton.dataset.deleteMessageId = message.id;
      deleteButton.innerHTML = '<i class="fa-solid fa-trash" aria-hidden="true"></i><span>Delete</span>';
      actions.append(deleteButton);
    }
    item.append(heading, details, body, actions);
    const messageAttachments = message.attachments || [];
    if (messageAttachments.length) item.append(renderParentMessageAttachments(messageAttachments));
    const replyList = message.replies || [];
    const conversation = document.createElement("section");
    conversation.className = "parent-message-history-conversation";
    const conversationTitle = document.createElement("h3");
    conversationTitle.textContent = "School replies";
    conversation.append(conversationTitle);
    if (!replyList.length) {
      const waiting = document.createElement("p");
      waiting.className = "parent-message-history-waiting";
      waiting.textContent = "Waiting for a school reply.";
      conversation.append(waiting);
    }
    replyList.forEach((reply) => {
      const replyCard = document.createElement("div");
      replyCard.className = "parent-message-history-reply";
      const replyHeading = document.createElement("strong");
      const replyBy = reply.author_name || "School staff";
      const replyRole = reply.author_role
        ? ` · ${reply.author_role.charAt(0).toUpperCase()}${reply.author_role.slice(1)}`
        : "";
      replyHeading.textContent = `Reply by ${replyBy}${replyRole} · ${new Date(reply.created_at).toLocaleString()}`;
      const replyBody = document.createElement("p");
      replyBody.textContent = reply.body;
      replyCard.append(replyHeading, replyBody);
      conversation.append(replyCard);
    });
    item.append(conversation);
    list.append(item);
  });
  container.replaceChildren(list);
}

function renderAttendanceMessageStudentIdentity(message) {
  const identity = document.createElement("div");
  identity.className = "parent-message-history-student";
  const name = message.student_name || "Student";
  const initials = name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "S";
  const photoUrl = getSafeParentStudentPhotoUrl(message.student_photo);
  const photoButton = document.createElement("button");
  photoButton.className = "parent-message-history-student-photo";
  photoButton.type = "button";
  photoButton.dataset.noAutoIcon = "";
  photoButton.disabled = !photoUrl;
  photoButton.setAttribute("aria-label", photoUrl ? `View ${name}'s photo` : `${name} photo unavailable`);
  if (photoUrl) {
    photoButton.dataset.studentPhotoSrc = photoUrl;
    photoButton.dataset.studentPhotoCaption = `${name} photo`;
  }
  const initialsEl = document.createElement("span");
  initialsEl.className = "parent-message-history-student-initials";
  initialsEl.textContent = initials;
  photoButton.append(initialsEl);
  if (photoUrl) {
    const image = document.createElement("img");
    image.alt = `${name} photo`;
    image.src = photoUrl;
    image.addEventListener("load", () => { initialsEl.hidden = true; }, { once: true });
    image.addEventListener("error", () => {
      image.remove();
      photoButton.disabled = true;
      photoButton.removeAttribute("data-student-photo-src");
      photoButton.removeAttribute("data-student-photo-caption");
      photoButton.setAttribute("aria-label", `${name} photo unavailable`);
    }, { once: true });
    photoButton.append(image);
  }
  const details = document.createElement("span");
  details.className = "parent-message-history-student-details";
  const nameEl = document.createElement("strong");
  nameEl.textContent = name;
  const codeEl = document.createElement("span");
  codeEl.textContent = `Student ID: ${message.student_code || "Not assigned"}`;
  details.append(nameEl, codeEl);
  identity.append(photoButton, details);
  return identity;
}

function getSafeParentStudentPhotoUrl(photoUrl) {
  if (!photoUrl) return "";
  try {
    const parsed = new URL(photoUrl, window.location.href);
    return ["https:", "http:"].includes(parsed.protocol) ? parsed.href : "";
  } catch {
    return "";
  }
}

function openAttendanceMessageDeleteDialog(messageId) {
  const message = attendanceMessageHistory.find((item) => item.id === messageId);
  if (!message || message.status !== "open") return;

  pendingAttendanceMessageDeleteId = message.id;
  document.getElementById("deleteAttendanceMessageDescription").textContent =
    `“${message.subject}” will be removed from your history and the school inbox.`;
  document.getElementById("deleteAttendanceMessageStatus").textContent = "";
  document.getElementById("confirmDeleteAttendanceMessage").disabled = false;
  document.getElementById("confirmDeleteAttendanceMessage").innerHTML =
    '<i class="fa-solid fa-trash" aria-hidden="true"></i> Delete message';
  document.getElementById("deleteAttendanceMessageDialog").showModal();
  document.getElementById("cancelDeleteAttendanceMessage").focus();
}

async function deleteAttendanceMessage(messageId, button) {
  const message = attendanceMessageHistory.find((item) => item.id === messageId);
  if (!message || message.status !== "open" || !attendanceMessageUser) return;

  button.disabled = true;
  button.innerHTML = '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Deleting…';
  const dialogStatus = document.getElementById("deleteAttendanceMessageStatus");
  dialogStatus.textContent = "";
  dialogStatus.classList.remove("is-error");
  try {
    const { data, error } = await window.supabaseClient
      .from("parent_messages")
      .delete()
      .eq("id", message.id)
      .eq("sender_id", attendanceMessageUser.id)
      .eq("status", "open")
      .select("id")
      .maybeSingle();
    if (error) throw error;
    if (!data) throw new Error("Only sent messages can be deleted.");

    attendanceMessageHistory = attendanceMessageHistory.filter((item) => item.id !== message.id);
    saveAttendanceMessageHistory(attendanceMessageHistory);
    renderAttendanceMessageHistory(attendanceMessageHistory);

    const objectPaths = (message.attachments || []).map((attachment) => attachment.object_path).filter(Boolean);
    let cleanupFailed = false;
    if (objectPaths.length) {
      const { error: storageError } = await window.supabaseClient.storage
        .from(PARENT_MESSAGE_BUCKET)
        .remove(objectPaths);
      cleanupFailed = Boolean(storageError);
      if (storageError) console.warn("Message deleted, but an attachment could not be removed:", storageError);
    }
    pendingAttendanceMessageDeleteId = null;
    document.getElementById("deleteAttendanceMessageDialog").close();
    setAttendancePageStatus(cleanupFailed
      ? "Message deleted. One or more attachments could not be removed."
      : "Message deleted.");
  } catch (error) {
    console.error("Could not delete parent message:", error);
    dialogStatus.textContent = error.message || "Could not delete this message.";
    dialogStatus.classList.add("is-error");
  } finally {
    button.disabled = false;
    button.innerHTML = '<i class="fa-solid fa-trash" aria-hidden="true"></i> Delete message';
  }
}

function attendanceHistoryCacheKey() {
  return attendanceMessageUser
    ? `${PARENT_ATTENDANCE_HISTORY_CACHE_PREFIX}${attendanceMessageUser.id}`
    : null;
}

function restoreCachedAttendanceMessageHistory() {
  const key = attendanceHistoryCacheKey();
  if (!key) return false;
  try {
    const cached = JSON.parse(localStorage.getItem(key) || "null");
    if (!cached || cached.user_id !== attendanceMessageUser.id || !Array.isArray(cached.messages)) return false;
    renderAttendanceMessageHistory(cached.messages);
    return true;
  } catch (error) {
    console.warn("Could not restore saved attendance messages:", error);
    return false;
  }
}

function saveAttendanceMessageHistory(messages) {
  const key = attendanceHistoryCacheKey();
  if (!key) return;
  const safeMessages = messages.slice(0, 50).map((message) => ({
    id: message.id,
    student_id: message.student_id,
    student_name: message.student_name || "Student",
    topic: message.topic,
    subject: message.subject,
    body: message.body,
    event_date: message.event_date,
    estimated_arrival: message.estimated_arrival || null,
    status: message.status,
    created_at: message.created_at,
    replies: (message.replies || []).map((reply) => ({
      body: reply.body,
      created_at: reply.created_at,
      author_name: reply.author_name || null,
      author_role: reply.author_role || null,
    })),
    attachments: (message.attachments || []).map((attachment) => ({
      file_name: attachment.file_name,
      content_type: attachment.content_type,
      size_bytes: attachment.size_bytes,
      object_path: attachment.object_path,
    })),
  }));
  try {
    localStorage.setItem(key, JSON.stringify({
      user_id: attendanceMessageUser.id,
      saved_at: new Date().toISOString(),
      messages: safeMessages,
    }));
  } catch (error) {
    console.warn("Could not save attendance message history locally:", error);
  }
}

function upsertCachedAttendanceMessage(message) {
  const key = attendanceHistoryCacheKey();
  if (!key) return;
  try {
    const cached = JSON.parse(localStorage.getItem(key) || "null");
    const previous = Array.isArray(cached?.messages) ? cached.messages : [];
    const messages = [message, ...previous.filter((item) => item.id !== message.id)]
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    saveAttendanceMessageHistory(messages);
  } catch (error) {
    console.warn("Could not update saved attendance messages:", error);
  }
}

function renderParentMessageAttachments(attachments) {
  const section = document.createElement("div");
  section.className = "parent-message-history-attachments";
  const heading = document.createElement("h3");
  heading.textContent = attachments.length === 1 ? "Attachment" : "Attachments";
  section.append(heading);
  const grid = document.createElement("div");
  grid.className = "parent-message-history-attachment-grid";
  attachments.forEach((attachment) => {
    if (attachment.content_type?.startsWith("image/") && attachment.signed_url) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "parent-message-history-image";
      button.dataset.noAutoIcon = "";
      button.setAttribute("aria-label", `Preview ${attachment.file_name}`);
      const image = document.createElement("img");
      image.src = attachment.signed_url;
      image.alt = attachment.file_name;
      image.loading = "lazy";
      const name = document.createElement("span");
      name.textContent = attachment.file_name;
      button.append(image, name);
      button.addEventListener("click", () => openParentMessagePreview(attachment.signed_url, attachment.file_name));
      grid.append(button);
      return;
    }

    const link = document.createElement("a");
    link.className = "parent-message-history-file";
    link.textContent = `${attachment.file_name} · ${formatParentMessageFileSize(attachment.size_bytes)}`;
    if (attachment.signed_url) {
      link.href = attachment.signed_url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
    } else {
      link.setAttribute("aria-disabled", "true");
    }
    grid.append(link);
  });
  section.append(grid);
  return section;
}

function openParentMessagePreview(src, caption) {
  const dialog = document.getElementById("parentMessageAttachmentPreview");
  document.getElementById("parentMessagePreviewImage").src = src;
  document.getElementById("parentMessagePreviewCaption").textContent = caption;
  dialog.showModal();
}

function formatParentMessageFileSize(bytes) {
  const size = Number(bytes) || 0;
  return size < 1024 * 1024 ? `${Math.max(1, Math.ceil(size / 1024))} KB` : `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function setAttendanceMessageStatus(message, isError = false) {
  const status = document.getElementById("parentMessageFormStatus");
  if (!status) return;
  status.textContent = message;
  status.classList.toggle("is-error", isError);
  status.classList.toggle("is-success", Boolean(message) && !isError);
}

function setAttendancePageStatus(message, isError = false) {
  const status = document.getElementById("attendancePageStatus");
  if (!status) return;
  status.textContent = message;
  status.classList.toggle("is-error", isError);
  status.classList.toggle("is-success", Boolean(message) && !isError);
}
