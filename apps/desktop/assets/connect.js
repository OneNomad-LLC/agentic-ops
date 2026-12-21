const [form, input, alertText, button] = ["form", "input", "[role=alert]", "button"].map((name) => document.querySelector(name));
const say = (text) => {
  alertText.textContent = text;
  alertText.hidden = !text;
};

window.desktop.server().then((server) => {
  if (!server) return;
  input.value = server;
  if (location.search.includes("failed")) say(`${server} could not be reached. Check your connection, then try again.`);
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  button.disabled = true;
  say("");
  const { error } = await window.desktop.setServer(input.value).catch(() => ({ error: "That did not work. Try again." }));
  button.disabled = false;
  if (error) say(error);
});
