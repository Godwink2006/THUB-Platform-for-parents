const FEES_MESSAGE_BUCKET = "parent-message-attachments";
const FEES_MESSAGE_CACHE_PREFIX = "tHubParentFeesMessages:v1:";
const FEES_SELECTED_STUDENT_KEY = "tHubParentSelectedStudentId";
const FEES_MAX_FILES = 5;
const FEES_MAX_PHOTO_SOURCE_SIZE = 25 * 1024 * 1024;
const FEES_MAX_FILE_SIZE = 5 * 1024 * 1024;
const FEES_MAX_COMPRESSED_PHOTO_SIZE = 1.5 * 1024 * 1024;
const FEES_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
let feesMessageUser = null;
let feesMessages = [];
let feesStudents = new Map();
let pendingFeesDeleteId = null;

document.addEventListener("DOMContentLoaded", initializeFeesMessagePage);

async function initializeFeesMessagePage() {
  const client = window.supabaseClient;
  const studentSelect = document.getElementById("feesMessageStudent");
  if (!client || !studentSelect) return;
  try {
    const { data: authData, error: authError } = await client.auth.getUser();
    if (authError || !authData?.user) {
      window.location.replace("/index.html");
      return;
    }
    feesMessageUser = authData.user;
    const { data: profile, error: profileError } = await client.from("profiles")
      .select("role, status").eq("id", feesMessageUser.id).single();
    if (profileError) throw profileError;
    if (String(profile?.role || "").toLowerCase() !== "parent" || String(profile?.status || "").toLowerCase() !== "active") {
      await window.disablePushNotificationsForCurrentUser?.(client);
      await client.auth.signOut();
      window.location.replace("/index.html");
      return;
    }

    restoreFeesMessageCache();
    const { data: links, error: linksError } = await client.from("parent_student_links")
      .select("student_id, students:student_id(id, student_id, profiles(full_name, photo_url))")
      .eq("parent_user_id", feesMessageUser.id).eq("status", "active");
    if (linksError) throw linksError;
    const students = (links || []).map((link) => Array.isArray(link.students) ? link.students[0] : link.students).filter(Boolean);
    feesStudents = new Map(students.map((student) => [String(student.id), student]));
    studentSelect.replaceChildren();
    if (!students.length) {
      studentSelect.add(new Option("No linked students found", ""));
      studentSelect.disabled = true;
      setFeesFormStatus("No linked students are available for this account.", true);
      setFeesPageStatus("No linked students are available for this account.", true);
      return;
    }
    students.forEach((student) => {
      const name = student.profiles?.full_name || student.student_id || "Student";
      studentSelect.add(new Option(`${name} · ${student.student_id || "ID not assigned"}`, student.id));
    });
    const rememberedStudent = sessionStorage.getItem(FEES_SELECTED_STUDENT_KEY);
    if (students.some((student) => String(student.id) === String(rememberedStudent))) studentSelect.value = rememberedStudent;
    sessionStorage.setItem(FEES_SELECTED_STUDENT_KEY, studentSelect.value);
    studentSelect.disabled = false;
    studentSelect.addEventListener("change", () => sessionStorage.setItem(FEES_SELECTED_STUDENT_KEY, studentSelect.value));
    document.getElementById("feesMessageTypeFilter").addEventListener("change", () => renderFeesMessages(feesMessages));

    const modal = document.getElementById("feesMessageModal");
    document.getElementById("openFeesMessageModal").addEventListener("click", () => modal.showModal());
    document.getElementById("closeFeesMessageModal").addEventListener("click", () => modal.close());
    document.getElementById("cancelFeesMessageModal").addEventListener("click", () => modal.close());
    document.getElementById("parentFeesMessageForm").addEventListener("submit", submitFeesMessage);

    const preview = document.getElementById("feesMessageAttachmentPreview");
    document.getElementById("closeFeesMessagePreview").addEventListener("click", () => preview.close());
    preview.addEventListener("click", (event) => { if (event.target === preview) preview.close(); });
    const deleteDialog = document.getElementById("deleteFeesMessageDialog");
    document.getElementById("cancelDeleteFeesMessage").addEventListener("click", () => {
      pendingFeesDeleteId = null;
      deleteDialog.close();
    });
    deleteDialog.addEventListener("cancel", () => { pendingFeesDeleteId = null; });
    deleteDialog.addEventListener("click", (event) => {
      if (event.target === deleteDialog) {
        pendingFeesDeleteId = null;
        deleteDialog.close();
      }
    });
    document.getElementById("confirmDeleteFeesMessage").addEventListener("click", (event) => {
      if (pendingFeesDeleteId) deleteFeesMessage(pendingFeesDeleteId, event.currentTarget);
    });
    document.getElementById("parentFeesMessageHistory").addEventListener("click", (event) => {
      const deleteButton = event.target.closest("[data-delete-fees-message-id]");
      if (deleteButton) openFeesDeleteDialog(deleteButton.dataset.deleteFeesMessageId);
      const photoButton = event.target.closest("[data-fees-photo-src]");
      if (photoButton) openFeesPreview(photoButton.dataset.feesPhotoSrc, photoButton.dataset.feesPhotoCaption || "Student photo");
      const attachmentButton = event.target.closest("[data-fees-attachment-src]");
      if (attachmentButton) openFeesPreview(attachmentButton.dataset.feesAttachmentSrc, attachmentButton.dataset.feesAttachmentCaption || "Attachment");
    });
    await loadFeesMessages();
  } catch (error) {
    console.error("Could not initialize fees messages:", error);
    studentSelect.replaceChildren(new Option("Unable to load students", ""));
    studentSelect.disabled = true;
    setFeesFormStatus("Could not load linked students. Refresh and try again.", true);
    setFeesPageStatus("Could not load linked students. Refresh and try again.", true);
  }
}

async function submitFeesMessage(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = document.getElementById("sendFeesMessage");
  const files = [...document.getElementById("feesMessageFiles").files];
  const studentId = document.getElementById("feesMessageStudent").value;
  const concern = document.getElementById("feesMessageConcern").value;
  const subjectText = document.getElementById("feesMessageSubject").value.trim();
  const body = document.getElementById("feesMessageBody").value.trim();
  if (!feesMessageUser) return;
  if (!studentId) return setFeesFormStatus("Select a student first.", true);
  if (files.length > FEES_MAX_FILES) return setFeesFormStatus("Choose no more than five files.", true);
  const limitCfg = window.getParentAttachmentMaxBytes
    ? await window.getParentAttachmentMaxBytes(10)
    : { maxMb: 5, maxBytes: FEES_MAX_FILE_SIZE };
  const maxDocBytes = limitCfg.maxBytes || FEES_MAX_FILE_SIZE;
  const maxDocMb = limitCfg.maxMb || 5;
  const unsupported = files.find((file) => {
    const allowed = file.type === "application/pdf" || file.type === "text/plain" || FEES_IMAGE_TYPES.has(file.type);
    const tooLarge = FEES_IMAGE_TYPES.has(file.type) ? file.size > Math.max(FEES_MAX_PHOTO_SOURCE_SIZE, maxDocBytes) : file.size > maxDocBytes;
    return !allowed || file.size < 1 || tooLarge;
  });
  if (unsupported) return setFeesFormStatus(`${unsupported.name} is unsupported or exceeds ${maxDocMb} MB.`, true);

  button.disabled = true;
  const photoCount = files.filter((file) => FEES_IMAGE_TYPES.has(file.type)).length;
  button.innerHTML = `<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> ${photoCount ? "Preparing photos…" : "Sending…"}`;
  setFeesFormStatus(photoCount ? "Compressing photos before upload…" : "");
  const uploadedPaths = [];
  try {
    const preparedFiles = [];
    let compressedCount = 0;
    for (const file of files) {
      if (FEES_IMAGE_TYPES.has(file.type)) {
        compressedCount += 1;
        setFeesFormStatus(`Compressing photo ${compressedCount} of ${photoCount}…`);
        preparedFiles.push(await compressFeesPhoto(file));
      } else preparedFiles.push(file);
    }
    const attachments = [];
    for (const file of preparedFiles) {
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-100) || "attachment";
      const path = `${studentId}/${feesMessageUser.id}/${crypto.randomUUID()}-${safeName}`;
      const { error } = await window.supabaseClient.storage.from(FEES_MESSAGE_BUCKET)
        .upload(path, file, { contentType: file.type, upsert: false });
      if (error) throw error;
      uploadedPaths.push(path);
      attachments.push({ object_path: path, file_name: file.name, content_type: file.type, size_bytes: file.size });
    }
    const date = document.getElementById("feesMessageDate").value || null;
    const subject = `${concern}: ${subjectText}`;
    if (subject.length > 120) throw new Error("Shorten the subject so it fits the 120 character limit.");
    const { data, error } = await window.supabaseClient.rpc("submit_parent_message", {
      p_student_id: studentId,
      p_category: "fees",
      p_subject: subject,
      p_body: body,
      p_event_date: date,
      p_estimated_arrival: null,
      p_topic: "fee_question",
      p_attachments: attachments,
    });
    if (error) throw error;
    const result = Array.isArray(data) ? data[0] : data;
    if (result?.message_id) {
      const student = feesStudents.get(String(studentId));
      upsertFeesMessage({
        id: result.message_id,
        student_id: studentId,
        student_name: student?.profiles?.full_name || "Student",
        student_code: student?.student_id || "",
        student_photo: student?.profiles?.photo_url || "",
        topic: "fee_question",
        subject,
        body,
        event_date: date,
        status: "open",
        created_at: new Date().toISOString(),
        replies: [],
        attachments,
      });
    }
    form.reset();
    document.getElementById("feesMessageStudent").value = studentId;
    await loadFeesMessages();
    document.getElementById("feesMessageModal").close();
    setFeesPageStatus("Fees message sent to the school accountant and admin.");
  } catch (error) {
    console.error("Could not submit fees message:", error);
    if (uploadedPaths.length) await window.supabaseClient.storage.from(FEES_MESSAGE_BUCKET).remove(uploadedPaths);
    setFeesFormStatus(window.getParentMessageSendError(error), true);
  } finally {
    button.disabled = false;
    button.innerHTML = '<i class="fa-solid fa-paper-plane" aria-hidden="true"></i> Send message';
  }
}

async function compressFeesPhoto(file) {
  const objectUrl = URL.createObjectURL(file);
  const image = new Image();
  try {
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error(`Could not read ${file.name}. Try another photo.`));
      image.src = objectUrl;
    });
    let scale = Math.min(1, 1920 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    let blob;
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
      blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/webp", Math.max(0.42, 0.82 - attempt * 0.07)));
      if (!blob) throw new Error(`Could not compress ${file.name}. Try another photo.`);
      if (blob.type !== "image/webp") {
        blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", Math.max(0.42, 0.82 - attempt * 0.07)));
        if (!blob) throw new Error(`Could not compress ${file.name}. Try another photo.`);
      }
      if (blob.size <= FEES_MAX_COMPRESSED_PHOTO_SIZE) break;
      scale *= 0.82;
    }
    if (blob.size > FEES_MAX_COMPRESSED_PHOTO_SIZE) {
      if (file.size <= FEES_MAX_COMPRESSED_PHOTO_SIZE) return file;
      throw new Error(`${file.name} could not be reduced below 1.5 MB. Choose a smaller photo.`);
    }
    if (blob.size >= file.size && file.size <= FEES_MAX_COMPRESSED_PHOTO_SIZE) return file;
    const extension = blob.type === "image/webp" ? ".webp" : ".jpg";
    return new File([blob], `${file.name.replace(/\.[^.]+$/, "") || "photo"}${extension}`, { type: blob.type, lastModified: file.lastModified });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function loadFeesMessages() {
  const container = document.getElementById("parentFeesMessageHistory");
  const cached = restoreFeesMessageCache();
  const { data, error } = await window.supabaseClient.from("parent_messages")
    .select("id, student_id, topic, subject, body, event_date, status, created_at")
    .eq("sender_id", feesMessageUser.id).eq("category", "fees")
    .order("created_at", { ascending: false }).limit(50);
  if (error) {
    if (!cached) container.textContent = "Your messages could not be loaded.";
    else setFeesPageStatus("Showing saved history. It could not be refreshed right now.", true);
    return;
  }
  if (!data?.length) {
    saveFeesMessageCache([]);
    renderFeesMessages([]);
    return;
  }
  const ids = data.map((message) => message.id);
  const studentIds = [...new Set(data.map((message) => message.student_id))];
  const [studentsResult, repliesResult, attachmentsResult] = await Promise.all([
    window.supabaseClient.from("students").select("id, student_id, profiles(full_name, photo_url)").in("id", studentIds),
    window.supabaseClient.rpc("get_parent_message_replies", { p_message_ids: ids }),
    window.supabaseClient.from("parent_message_attachments").select("id, message_id, object_path, file_name, content_type, size_bytes").in("message_id", ids),
  ]);
  if (studentsResult.error) console.warn("Could not load student info for fees messages:", studentsResult.error);
  if (repliesResult.error) console.warn("Could not load fees message replies:", repliesResult.error);
  if (attachmentsResult.error) console.warn("Could not load fees message attachments:", attachmentsResult.error);
  const students = new Map((studentsResult.data || []).map((student) => [student.id, student]));
  const replies = new Map();
  (repliesResult.data || []).forEach((reply) => {
    const group = replies.get(reply.message_id) || [];
    group.push(reply);
    replies.set(reply.message_id, group);
  });
  const attachmentRows = attachmentsResult.data || [];
  let signed = new Map();
  if (attachmentRows.length) {
    const { data: urls, error: signedError } = await window.supabaseClient.storage.from(FEES_MESSAGE_BUCKET)
      .createSignedUrls(attachmentRows.map((row) => row.object_path), 300);
    if (signedError) console.warn("Could not sign fees message attachments:", signedError);
    signed = new Map((urls || []).map((url) => [url.path, url.signedUrl]));
  }
  const attachments = new Map();
  attachmentRows.forEach((row) => {
    const group = attachments.get(row.message_id) || [];
    group.push({ ...row, signed_url: signed.get(row.object_path) });
    attachments.set(row.message_id, group);
  });
  const messages = data.map((message) => {
    const student = students.get(message.student_id);
    return {
      ...message,
      student_name: student?.profiles?.full_name || "Student",
      student_code: student?.student_id || "",
      student_photo: student?.profiles?.photo_url || "",
      replies: replies.get(message.id) || [],
      attachments: attachments.get(message.id) || [],
    };
  });
  saveFeesMessageCache(messages);
  renderFeesMessages(messages);
}

function renderFeesMessages(messages) {
  const container = document.getElementById("parentFeesMessageHistory");
  feesMessages = Array.isArray(messages) ? messages : [];
  const selectedType = document.getElementById("feesMessageTypeFilter")?.value || "all";
  const visibleMessages = feesMessages.filter((message) =>
    selectedType === "all" || message.subject?.split(":", 1)[0] === selectedType,
  );
  if (!visibleMessages.length) {
    const empty = document.createElement("p");
    empty.className = "parent-state";
    empty.textContent = feesMessages.length ? "No messages match this type." : "No fees messages sent yet.";
    container.replaceChildren(empty);
    return;
  }
  const list = document.createElement("div");
  list.className = "parent-message-history-list";
  visibleMessages.forEach((message) => {
    const card = document.createElement("article");
    card.className = "parent-message-history-item";
    card.append(renderFeesStudentIdentity(message));
    const subject = document.createElement("strong");
    subject.textContent = message.subject;
    const meta = document.createElement("span");
    const sentAt = new Date(message.created_at).toLocaleString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
    meta.textContent = `Fees · Sent ${sentAt}`;
    const body = document.createElement("p");
    body.className = "parent-message-history-body";
    body.textContent = message.body;
    const actions = document.createElement("div");
    actions.className = "parent-message-history-card-actions";
    const status = document.createElement("span");
    status.className = `parent-message-status is-${message.status}`;
    status.textContent = message.status === "resolved" ? "Resolved" : "Sent";
    actions.append(status);
    if (message.status === "open") {
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "parent-message-delete";
      remove.dataset.deleteFeesMessageId = message.id;
      remove.innerHTML = '<i class="fa-solid fa-trash" aria-hidden="true"></i><span>Delete</span>';
      actions.append(remove);
    }
    card.append(subject, meta, body, actions);
    const files = renderFeesAttachments(message.attachments || []);
    if (files) card.append(files);
    card.append(renderFeesReplies(message.replies || []));
    list.append(card);
  });
  container.replaceChildren(list);
}

function renderFeesStudentIdentity(message) {
  const wrapper = document.createElement("div");
  wrapper.className = "parent-message-history-student";
  const name = message.student_name || "Student";
  const initials = name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "S";
  const photoUrl = safeFeesPhotoUrl(message.student_photo);
  const photo = document.createElement("button");
  photo.type = "button";
  photo.className = "parent-message-history-student-photo";
  photo.dataset.noAutoIcon = "";
  photo.disabled = !photoUrl;
  const initialText = document.createElement("span");
  initialText.className = "parent-message-history-student-initials";
  initialText.textContent = initials;
  photo.append(initialText);
  if (photoUrl) {
    photo.dataset.feesPhotoSrc = photoUrl;
    photo.dataset.feesPhotoCaption = `${name} photo`;
    photo.setAttribute("aria-label", `View ${name}'s photo`);
    const image = document.createElement("img");
    image.src = photoUrl;
    image.alt = `${name} photo`;
    image.addEventListener("load", () => { initialText.hidden = true; }, { once: true });
    image.addEventListener("error", () => {
      image.remove();
      photo.disabled = true;
      photo.removeAttribute("data-fees-photo-src");
      photo.removeAttribute("data-fees-photo-caption");
    }, { once: true });
    photo.append(image);
  } else photo.setAttribute("aria-label", `${name} photo unavailable`);
  const details = document.createElement("span");
  details.className = "parent-message-history-student-details";
  const nameEl = document.createElement("strong");
  nameEl.textContent = name;
  const codeEl = document.createElement("span");
  codeEl.textContent = `Student ID: ${message.student_code || "Not assigned"}`;
  details.append(nameEl, codeEl);
  wrapper.append(photo, details);
  return wrapper;
}

function renderFeesAttachments(attachments) {
  if (!attachments.length) return null;
  const section = document.createElement("section");
  section.className = "parent-message-history-attachments";
  const title = document.createElement("h3");
  title.textContent = attachments.length === 1 ? "Attachment" : "Attachments";
  const grid = document.createElement("div");
  grid.className = "parent-message-history-attachment-grid";
  section.append(title, grid);
  attachments.forEach((attachment) => {
    if (attachment.content_type?.startsWith("image/") && attachment.signed_url) {
      const preview = document.createElement("button");
      preview.type = "button";
      preview.dataset.noAutoIcon = "";
      preview.dataset.feesAttachmentSrc = attachment.signed_url;
      preview.dataset.feesAttachmentCaption = attachment.file_name;
      preview.className = "parent-message-history-image";
      preview.setAttribute("aria-label", `Preview ${attachment.file_name}`);
      const image = document.createElement("img");
      image.src = attachment.signed_url;
      image.alt = attachment.file_name;
      image.loading = "lazy";
      const filename = document.createElement("span");
      filename.textContent = attachment.file_name;
      preview.append(image, filename);
      grid.append(preview);
      return;
    }
    const link = document.createElement("a");
    link.className = "parent-message-history-file";
    link.textContent = `${attachment.file_name} · ${formatFeesFileSize(attachment.size_bytes)}`;
    if (attachment.signed_url) {
      link.href = attachment.signed_url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
    } else link.setAttribute("aria-disabled", "true");
    grid.append(link);
  });
  return section;
}

function renderFeesReplies(replies) {
  const section = document.createElement("section");
  section.className = "parent-message-history-conversation";
  const title = document.createElement("h3");
  title.textContent = "School replies";
  section.append(title);
  if (!replies.length) {
    const waiting = document.createElement("p");
    waiting.className = "parent-message-history-waiting";
    waiting.textContent = "Waiting for a school reply.";
    section.append(waiting);
  }
  replies.forEach((reply) => {
    const card = document.createElement("div");
    card.className = "parent-message-history-reply";
    const heading = document.createElement("strong");
    const role = reply.author_role ? ` · ${reply.author_role[0].toUpperCase()}${reply.author_role.slice(1)}` : "";
    heading.textContent = `Reply by ${reply.author_name || "School staff"}${role} · ${new Date(reply.created_at).toLocaleString()}`;
    const body = document.createElement("p");
    body.textContent = reply.body;
    card.append(heading, body);
    section.append(card);
  });
  return section;
}

async function deleteFeesMessage(messageId, button) {
  const message = feesMessages.find((item) => item.id === messageId);
  if (!message || message.status !== "open") return;
  button.disabled = true;
  button.innerHTML = '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Deleting…';
  const status = document.getElementById("deleteFeesMessageStatus");
  status.textContent = "";
  status.classList.remove("is-error");
  try {
    const { data, error } = await window.supabaseClient.from("parent_messages").delete()
      .eq("id", message.id).eq("sender_id", feesMessageUser.id).eq("status", "open")
      .select("id").maybeSingle();
    if (error) throw error;
    if (!data) throw new Error("Only sent messages can be deleted.");
    feesMessages = feesMessages.filter((item) => item.id !== message.id);
    saveFeesMessageCache(feesMessages);
    renderFeesMessages(feesMessages);
    const paths = (message.attachments || []).map((attachment) => attachment.object_path).filter(Boolean);
    let cleanupFailed = false;
    if (paths.length) {
      const { error: storageError } = await window.supabaseClient.storage.from(FEES_MESSAGE_BUCKET).remove(paths);
      cleanupFailed = Boolean(storageError);
      if (storageError) console.warn("Fees message deleted, but an attachment could not be removed:", storageError);
    }
    pendingFeesDeleteId = null;
    document.getElementById("deleteFeesMessageDialog").close();
    setFeesPageStatus(cleanupFailed ? "Message deleted. An attachment could not be removed." : "Message deleted.");
  } catch (error) {
    status.textContent = error.message || "Could not delete this message.";
    status.classList.add("is-error");
  } finally {
    button.disabled = false;
    button.innerHTML = '<i class="fa-solid fa-trash" aria-hidden="true"></i> Delete message';
  }
}

function openFeesDeleteDialog(messageId) {
  const message = feesMessages.find((item) => item.id === messageId);
  if (!message || message.status !== "open") return;
  pendingFeesDeleteId = message.id;
  document.getElementById("deleteFeesMessageDescription").textContent = `“${message.subject}” will be removed from your history and the school inbox.`;
  document.getElementById("deleteFeesMessageStatus").textContent = "";
  document.getElementById("confirmDeleteFeesMessage").disabled = false;
  document.getElementById("deleteFeesMessageDialog").showModal();
}

function restoreFeesMessageCache() {
  if (!feesMessageUser) return false;
  try {
    const cached = JSON.parse(localStorage.getItem(`${FEES_MESSAGE_CACHE_PREFIX}${feesMessageUser.id}`) || "null");
    if (cached?.user_id !== feesMessageUser.id || !Array.isArray(cached.messages)) return false;
    renderFeesMessages(cached.messages);
    return true;
  } catch (error) {
    console.warn("Could not restore fees message history:", error);
    return false;
  }
}

function saveFeesMessageCache(messages) {
  if (!feesMessageUser) return;
  const safeMessages = messages.slice(0, 50).map((message) => ({
    id: message.id,
    student_id: message.student_id,
    student_name: message.student_name || "Student",
    student_code: message.student_code || "",
    student_photo: message.student_photo || "",
    topic: message.topic,
    subject: message.subject,
    body: message.body,
    event_date: message.event_date || null,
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
    localStorage.setItem(`${FEES_MESSAGE_CACHE_PREFIX}${feesMessageUser.id}`, JSON.stringify({ user_id: feesMessageUser.id, saved_at: new Date().toISOString(), messages: safeMessages }));
  } catch (error) {
    console.warn("Could not cache fees messages:", error);
  }
}

function upsertFeesMessage(message) {
  let cached = null;
  try { cached = JSON.parse(localStorage.getItem(`${FEES_MESSAGE_CACHE_PREFIX}${feesMessageUser.id}`) || "null"); }
  catch (error) { console.warn("Could not read cached fees messages before updating:", error); }
  const previous = Array.isArray(cached?.messages) ? cached.messages : [];
  saveFeesMessageCache([message, ...previous.filter((item) => item.id !== message.id)]);
  restoreFeesMessageCache();
}

function openFeesPreview(src, caption) {
  document.getElementById("feesMessagePreviewImage").src = src;
  document.getElementById("feesMessagePreviewCaption").textContent = caption;
  document.getElementById("feesMessageAttachmentPreview").showModal();
}

function safeFeesPhotoUrl(value) {
  if (!value) return "";
  try {
    const url = new URL(value, window.location.href);
    return ["https:", "http:"].includes(url.protocol) ? url.href : "";
  } catch { return ""; }
}

function formatFeesFileSize(bytes) {
  const size = Number(bytes) || 0;
  return size < 1024 * 1024 ? `${Math.max(1, Math.ceil(size / 1024))} KB` : `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function setFeesFormStatus(text, isError = false) {
  const status = document.getElementById("feesMessageFormStatus");
  status.textContent = text;
  status.classList.toggle("is-error", isError);
  status.classList.toggle("is-success", Boolean(text) && !isError);
}

function setFeesPageStatus(text, isError = false) {
  const status = document.getElementById("feesPageStatus");
  status.textContent = text;
  status.classList.toggle("is-error", isError);
  status.classList.toggle("is-success", Boolean(text) && !isError);
}
