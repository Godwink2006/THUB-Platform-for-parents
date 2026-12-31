document.addEventListener("DOMContentLoaded", loadParentSettings);

async function loadParentSettings() {
  try {
    const client = window.supabaseClient;
    if (!client) throw new Error("The parent portal could not connect.");
    const authCtx =
      typeof window.getAuthContext === "function"
        ? await window.getAuthContext()
        : null;
    let user = authCtx?.user;
    let profile = authCtx?.profile;

    if (!user) {
      const { data: authData, error: authError } = await client.auth.getUser();
      if (authError || !authData?.user) {
        window.location.replace("/index.html");
        return;
      }
      user = authData.user;
    }

    if (!profile) {
      const { data, error: profileError } = await client
        .from("profiles")
        .select("role, status")
        .eq("id", user.id)
        .single();
      if (profileError) throw profileError;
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

    await window.initPushNotificationSetup?.({
      buttonId: "parentPushToggle",
      statusId: "parentPushStatus",
    });
  } catch (error) {
    console.error("Could not load parent settings:", error);
    const status = document.getElementById("parentPushStatus");
    if (status) status.textContent = "Settings could not be loaded. Refresh and try again.";
  } finally {
    document.body.classList.remove("parent-auth-checking");
    document.querySelector(".parent-auth-loading")?.remove();
    document.documentElement.style.visibility = "";
  }
}
