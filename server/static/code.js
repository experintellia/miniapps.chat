// The copy button of /auth/code
const copy = document.getElementById("copy"), said = document.getElementById("said");
copy?.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(document.getElementById("code").textContent.replace(/\D/g, ""));
    copy.textContent = said.textContent = "Copied";
  } catch { said.textContent = copy.textContent = "Press and hold the code to copy it"; }
  setTimeout(() => { copy.textContent = "Copy code"; said.textContent = ""; }, 2000);
});
