document.addEventListener("DOMContentLoaded", () => {
  const isCounselor = window.location.pathname.includes("counselor");
  const currentUserRole = isCounselor ? "counselor" : "student";
  const currentStudentName = localStorage.getItem("sti_student_name") || "Student";
  const counselorName = "Ms. Elena Reyes (RGC)";

  const quickSupportForm = document.getElementById("quickSupportForm");
  const quickSupportInput = document.getElementById("quickSupportNote");
  const quickSupportFeedback = document.getElementById("quickSupportFeedback");

  const msgIconBtn = document.getElementById("msgIconBtn");
  const msgDropdown = document.getElementById("msgDropdown");
  const msgBadge = document.getElementById("msgBadge");
  const msgListContainer = document.getElementById("msgListContainer");

  const notifIconBtn = document.getElementById("notifIconBtn");
  const notifDropdown = document.getElementById("notifDropdown");
  const notifBadge = document.getElementById("notifBadge");
  const notifListContainer = document.getElementById("notifListContainer");
  const markAllReadBtn = document.getElementById("markAllReadBtn");

  const composeModal = document.getElementById("composeMsgModal");
  const openComposeBtn = document.getElementById("openComposeBtn");
  const closeComposeModal = document.getElementById("closeComposeModal");
  const cancelComposeBtn = document.getElementById("cancelComposeBtn");
  const sendMessageForm = document.getElementById("sendMessageForm");
  let activeConcernId = null;
  const msgRecipientInput = document.getElementById("msgRecipient");
  const msgContentInput = document.getElementById("msgContentInput");

  const getNotifications = () => JSON.parse(localStorage.getItem("sti_notifications") || "[]");
  const saveNotifications = (list) => localStorage.setItem("sti_notifications", JSON.stringify(list));

  const getMessages = () => JSON.parse(localStorage.getItem("sti_messages") || "[]");
  const saveMessages = (list) => localStorage.setItem("sti_messages", JSON.stringify(list));

  if (quickSupportForm) {
    quickSupportForm.addEventListener("submit", (e) => {
      e.preventDefault();

      const note = quickSupportInput ? quickSupportInput.value.trim() : "";
      const timestamp = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

      const notifs = getNotifications();
      notifs.unshift({
        id: Date.now(),
        targetRole: "counselor",
        title: `Check-In Signal from ${currentStudentName}`,
        body: note ? `"${note}"` : "Student requested a counselor check-in (no note provided).",
        studentName: currentStudentName,
        time: timestamp,
        read: false
      });
      saveNotifications(notifs);

      const messages = getMessages();
      messages.unshift({
        id: Date.now() + 1,
        from: currentStudentName,
        to: counselorName,
        senderRole: "student",
        body: note || "Hi Ms. Elena, I'm feeling a bit overwhelmed and would appreciate a check-in.",
        time: timestamp,
        readByCounselor: false,
        readByStudent: true
      });
      saveMessages(messages);

      if (quickSupportInput) quickSupportInput.value = "";
      if (quickSupportFeedback) {
        quickSupportFeedback.style.display = "block";
        quickSupportFeedback.style.color = "#16a34a";
        quickSupportFeedback.style.marginTop = "10px";
        quickSupportFeedback.style.fontSize = "0.85rem";
        quickSupportFeedback.style.fontWeight = "600";
        quickSupportFeedback.textContent = "✓ Signal sent! Ms. Elena Reyes has been notified and will message you soon.";
        setTimeout(() => {
          quickSupportFeedback.style.display = "none";
        }, 5000);
      }
    });
  }

  function renderNotifications() {
    if (!notifListContainer) return;
    const allNotifs = getNotifications().filter(n => n.targetRole === currentUserRole);
    const unreadCount = allNotifs.filter(n => !n.read).length;

    if (notifBadge) {
      notifBadge.style.display = unreadCount > 0 ? "inline-block" : "none";
      notifBadge.textContent = unreadCount;
    }

    if (allNotifs.length === 0) {
      notifListContainer.innerHTML = `<p class="empty-dropdown">No notifications yet.</p>`;
      return;
    }

    notifListContainer.innerHTML = allNotifs.map(n => `
      <div class="dropdown-item ${n.read ? "" : "unread"}" data-id="${n.id}" data-student="${n.studentName || ""}" data-related-table="${n.relatedTable || ""}" data-related-id="${n.relatedId || ""}">
        <div class="dropdown-item-title">${n.title}</div>
        <div class="dropdown-item-text">${n.body}</div>
        <div class="dropdown-item-time">${n.time} ${isCounselor ? "• Click to message student" : ""}</div>
      </div>
    `).join("");

    notifListContainer.querySelectorAll(".dropdown-item").forEach(item => {
      item.addEventListener("click", () => {
        const id = Number(item.dataset.id);
        const updated = getNotifications().map(n => n.id === id ? { ...n, read: true } : n);
        saveNotifications(updated);
        window.STIShared?.markNotificationRead(id).catch(err => console.error('[Supabase] mark notification read:', err));
        renderNotifications();

        if (isCounselor && composeModal) {
          activeConcernId = item.dataset.relatedTable === "student_concerns" ? item.dataset.relatedId : null;
          notifDropdown.style.display = "none";
          msgRecipientInput.value = item.dataset.student || currentStudentName;
          composeModal.style.display = "flex";
        }
      });
    });
  }

  if (markAllReadBtn) {
    markAllReadBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const updated = getNotifications().map(n =>
        n.targetRole === currentUserRole ? { ...n, read: true } : n
      );
      saveNotifications(updated);
      window.STIShared?.markAllNotificationsRead().catch(err => console.error('[Supabase] mark notifications read:', err));
      renderNotifications();
    });
  }

  function renderMessages() {
    if (!msgListContainer) return;
    const msgs = getMessages();
    const unreadCount = msgs.filter(m =>
      isCounselor ? !m.readByCounselor : !m.readByStudent
    ).length;

    if (msgBadge) {
      msgBadge.style.display = unreadCount > 0 ? "inline-block" : "none";
      msgBadge.textContent = unreadCount;
    }

    if (msgs.length === 0) {
      msgListContainer.innerHTML = `<p class="empty-dropdown">No messages yet.</p>`;
      return;
    }

    msgListContainer.innerHTML = msgs.map(m => {
      const isUnread = isCounselor ? !m.readByCounselor : !m.readByStudent;
      return `
        <div class="dropdown-item ${isUnread ? "unread" : ""}" data-id="${m.id}">
          <div class="dropdown-item-title">${m.from} → ${m.to}</div>
          <div class="dropdown-item-text">${m.body}</div>
          <div class="dropdown-item-time">${m.time} • Click to reply</div>
        </div>
      `;
    }).join("");

    msgListContainer.querySelectorAll(".dropdown-item").forEach(item => {
      item.addEventListener("click", () => {
        const id = Number(item.dataset.id);
        const updated = getMessages().map(m => {
          if (m.id === id) {
            return isCounselor ? { ...m, readByCounselor: true } : { ...m, readByStudent: true };
          }
          return m;
        });
        saveMessages(updated);
        renderMessages();

        if (composeModal) {
          msgDropdown.style.display = "none";
          msgRecipientInput.value = isCounselor ? currentStudentName : counselorName;
          composeModal.style.display = "flex";
        }
      });
    });
  }

  if (openComposeBtn && composeModal) {
    openComposeBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      msgDropdown.style.display = "none";
      msgRecipientInput.value = isCounselor ? currentStudentName : counselorName;
      composeModal.style.display = "flex";
    });
  }

  [closeComposeModal, cancelComposeBtn].forEach(btn => {
    if (btn) btn.addEventListener("click", () => composeModal.style.display = "none");
  });

  if (sendMessageForm) {
    sendMessageForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const text = msgContentInput.value.trim();
      if (!text) return;

      if (activeConcernId && window.STIShared) {
        try {
          await window.STIShared.respondToConcern(activeConcernId, text);
          activeConcernId = null;
          msgContentInput.value = "";
          composeModal.style.display = "none";
          return;
        } catch (error) {
          console.error("[Supabase] counselor response:", error);
          alert("Sorry, that response could not be sent. Please try again.");
          return;
        }
      }

      const timestamp = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      const msgs = getMessages();
      msgs.unshift({
        id: Date.now(),
        from: isCounselor ? counselorName : currentStudentName,
        to: msgRecipientInput.value,
        senderRole: currentUserRole,
        body: text,
        time: timestamp,
        readByCounselor: isCounselor,
        readByStudent: !isCounselor
      });
      saveMessages(msgs);

      const notifs = getNotifications();
      notifs.unshift({
        id: Date.now() + 2,
        targetRole: isCounselor ? "student" : "counselor",
        title: `New Message from ${isCounselor ? counselorName : currentStudentName}`,
        body: text,
        studentName: currentStudentName,
        time: timestamp,
        read: false
      });
      saveNotifications(notifs);

      msgContentInput.value = "";
      composeModal.style.display = "none";
      renderMessages();
      renderNotifications();
    });
  }

  if (msgIconBtn && msgDropdown) {
    msgIconBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const isOpen = msgDropdown.style.display === "block";
      msgDropdown.style.display = isOpen ? "none" : "block";
      if (notifDropdown) notifDropdown.style.display = "none";
    });
  }

  if (notifIconBtn && notifDropdown) {
    notifIconBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const isOpen = notifDropdown.style.display === "block";
      notifDropdown.style.display = isOpen ? "none" : "block";
      if (msgDropdown) msgDropdown.style.display = "none";
    });
  }

  document.addEventListener("click", () => {
    if (msgDropdown) msgDropdown.style.display = "none";
    if (notifDropdown) notifDropdown.style.display = "none";
  });

  window.addEventListener("storage", () => {
    renderNotifications();
    renderMessages();
  });

  renderNotifications();
  renderMessages();
});
