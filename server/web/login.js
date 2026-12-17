"use strict";
document.getElementById("form").addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    await api("/api/review/login", { method: "POST", json: { password: document.getElementById("password").value } });
    location.href = "/review";
  } catch (err) {
    showMsg(document.getElementById("msg"), err.message);
  }
});
