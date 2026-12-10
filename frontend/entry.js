import { request, session } from "./client.js";

const page = document.body.dataset.page;
if (page === "index" && session.token) location.replace("dashboard.html");
const sample = document.querySelector(".sample");
if (sample) {
    sample.addEventListener("change", () => {
        const done = sample.querySelectorAll("input:checked").length;
        const total = sample.querySelectorAll("input").length;
        sample.querySelector("progress").value = done;
        sample.querySelector("output").textContent = done + " of " + total + " done";
    });
}
const form = document.querySelector("#credentials");
if (form) {
    const register = page === "register";
    const password = form.elements.password;
    const confirm = form.elements.confirm;
    form.querySelector("#reveal").addEventListener("change", event => {
        password.type = event.target.checked ? "text" : "password";
        if (confirm) confirm.type = password.type;
    });
    form.addEventListener("input", () => confirm?.setCustomValidity(""));
    form.addEventListener("submit", async event => {
        event.preventDefault();
        if (confirm && confirm.value !== password.value) {
            confirm.setCustomValidity("Passwords must match.");
            confirm.reportValidity();
            return;
        }
        const button = form.querySelector("button");
        const error = form.querySelector("#error");
        const label = button.textContent;
        button.disabled = true;
        button.setAttribute("aria-busy", "true");
        button.textContent = register ? "Creating account…" : "Signing in…";
        error.textContent = "";
        try {
            const email = form.elements.email.value.trim();
            if (register) {
                const name = form.elements.name.value.trim();
                if (!name) throw new Error("Enter your name.");
                await request("/users/", "POST", { name, email, password: password.value }, true);
                location.assign("login.html");
            } else {
                const result = await request("/users/login", "POST", new URLSearchParams({ username: email, password: password.value }), true);
                session.enter(result.access_token);
                location.assign("dashboard.html");
            }
        } catch (issue) {
            error.textContent = issue.message;
            button.disabled = false;
            button.removeAttribute("aria-busy");
            button.textContent = label;
        }
    });
}
