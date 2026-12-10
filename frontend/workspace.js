import { request, session } from "./client.js";

const $ = selector => document.querySelector(selector);
const page = document.body.dataset.page;
const params = new URLSearchParams(location.search);
const surface = $("#surface");
const status = $("#status");
const dialog = $("#editor");
const form = $("#edit-form");
let user, projects = [], tasks = [], accounts = [];
let query = "", projectFilter = params.get("project") || "", scope = "all";
let submitEdit, busy = false, messageTimer;
const itemNames = { tasks: "task", projects: "project", users: "account" };

function el(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
}
function button(text, action, style) {
    const node = el("button", text, style);
    node.type = "button";
    node.onclick = action;
    return node;
}
function link(text, href) {
    const node = el("a", text);
    node.href = href;
    return node;
}
function section(title, action) {
    const box = el("section", undefined, "sheet");
    const header = el("header");
    header.append(el("h2", title));
    if (action) header.append(action);
    box.append(header);
    return box;
}
function meter(done, total) {
    const node = el("progress");
    node.max = total || 1;
    node.value = done;
    node.setAttribute("aria-label", done + " of " + total + " tasks complete");
    return node;
}
function announce(text) {
    clearTimeout(messageTimer);
    $("#feedback").textContent = text;
    messageTimer = setTimeout(() => $("#feedback").textContent = "", 3500);
}
function taskList(items, editable) {
    const list = el("ul", undefined, "rows");
    for (const task of items) {
        const row = el("li");
        const label = el("label", undefined, "task-label");
        const check = el("input");
        check.type = "checkbox";
        check.checked = task.is_completed;
        check.onchange = async () => {
            const value = check.checked;
            row.inert = true;
            try {
                await request("/tasks/" + task.id, "PUT", { name: task.name, is_completed: value });
                task.is_completed = value;
                render();
                surface.querySelector('[data-task="' + task.id + '"]')?.focus({ preventScroll: true });
                announce(value ? "Task completed." : "Task reopened.");
            } catch (error) {
                check.checked = task.is_completed;
                announce(error.message);
            } finally { row.inert = false; }
        };
        check.dataset.task = task.id;
        label.append(check, el("span", task.name));
        row.append(label);
        if (editable) row.append(controls("tasks", task));
        list.append(row);
    }
    return list;
}
function controls(kind, item) {
    const actions = el("div", undefined, "tools");
    if (kind !== "users") actions.append(button("Edit", () => edit(kind, item)));
    const remove = button("Delete", () => removeItem(kind, item), "delete");
    remove.disabled = kind === "users" && item.id === user.id;
    actions.append(remove);
    for (const control of actions.children) control.setAttribute("aria-label", control.textContent + " " + item.name);
    return actions;
}
function projectCards() {
    const grid = el("div", undefined, "collection");
    const counts = new Map();
    for (const task of tasks) {
        const count = counts.get(task.project_id) || [0, 0];
        count[0] += Number(task.is_completed);
        count[1]++;
        counts.set(task.project_id, count);
    }
    for (const project of projects) {
        const card = el("article", undefined, "project");
        const title = el("h2");
        title.append(link(project.name, "tasks.html?project=" + project.id));
        card.append(title);
        if (project.description) card.append(el("p", project.description));
        const [done, total] = counts.get(project.id) || [0, 0];
        const foot = el("div", undefined, "project-foot");
        foot.append(el("small", done + " of " + total + " done"), meter(done, total));
        if (page === "projects") foot.append(controls("projects", project));
        card.append(foot);
        grid.append(card);
    }
    return grid;
}
function empty(title, action) {
    const box = el("div", undefined, "empty");
    box.append(el("p", title));
    if (action) box.append(action);
    return box;
}
function overview() {
    const done = tasks.filter(t => t.is_completed).length;
    const summary = el("div", undefined, "summary");
    for (const [label, number, href] of [["Open tasks", tasks.length - done, "tasks.html?status=open"], ["Completed", done, "tasks.html?status=done"], ["Projects", projects.length, "projects.html"]]) {
        const tile = link("", href);
        tile.append(el("span", label), el("strong", String(number)));
        summary.append(tile);
    }
    const queue = section("Next tasks", link("All tasks", "tasks.html"));
    const open = tasks.filter(t => !t.is_completed);
    queue.append(open.length ? taskList(open.slice(0, 5), false) : empty("No open tasks."));
    const collection = section("Projects", link("View projects", "projects.html"));
    collection.append(projects.length ? projectCards() : empty("No projects yet.", button("Create project", () => edit("projects"))));
    surface.replaceChildren(summary, queue, collection);
}
function drawResults(results) {
    const groups = new Map();
    const needle = query.trim().toLowerCase();
    for (const task of tasks) {
        if (projectFilter && projectFilter !== String(task.project_id)) continue;
        if (scope === "done" && !task.is_completed || scope === "open" && task.is_completed) continue;
        if (!task.name.toLowerCase().includes(needle)) continue;
        if (!groups.has(task.project_id)) groups.set(task.project_id, []);
        groups.get(task.project_id).push(task);
    }
    results.replaceChildren();
    for (const project of projects) {
        if (!groups.has(project.id)) continue;
        const box = section(project.name);
        box.append(taskList(groups.get(project.id), true));
        results.append(box);
    }
    if (!results.children.length) results.append(empty(tasks.length ? "No matching tasks." : projects.length ? "No tasks yet." : "Create a project first.", tasks.length ? button("Clear filters", () => { query = projectFilter = ""; scope = "all"; render(); }) : button(projects.length ? "New task" : "New project", () => edit(projects.length ? "tasks" : "projects"))));
}
function taskPage() {
    const toolbar = el("div", undefined, "filters");
    const results = el("div", undefined, "results");
    const search = el("input");
    search.type = "search";
    search.placeholder = "Search tasks";
    search.setAttribute("aria-label", "Search tasks");
    search.value = query;
    search.oninput = () => { query = search.value; drawResults(results); };
    const select = el("select");
    select.setAttribute("aria-label", "Project filter");
    select.add(new Option("All projects", ""));
    projects.forEach(p => select.add(new Option(p.name, p.id)));
    select.value = projectFilter;
    select.onchange = () => { projectFilter = select.value; drawResults(results); };
    const group = el("div", undefined, "switcher");
    for (const [key, name] of [["all","All"],["open","Open"],["done","Done"]]) {
        const tab = button(name, () => {
            scope = key;
            for (const child of group.children) child.setAttribute("aria-pressed", String(child === tab));
            drawResults(results);
        });
        tab.setAttribute("aria-pressed", String(scope === key));
        group.append(tab);
    }
    toolbar.append(search, select, group);
    surface.replaceChildren(toolbar, results);
    drawResults(results);
}
function render() {
    if (page === "dashboard") overview();
    if (page === "tasks") taskPage();
    if (page === "projects") surface.replaceChildren(projects.length ? projectCards() : empty("No projects yet.", button("Create project", () => edit("projects"))));
    if (page === "admin") {
        const box = section("Workspace members");
        for (const account of accounts) {
            const row = el("article", undefined, "member");
            const name = el("div");
            name.append(el("strong", account.name), el("small", account.email));
            row.append(name, el("span", account.role, "tag"), el("small", account.is_active ? "Active" : "Inactive"), controls("users", account));
            box.append(row);
        }
        surface.replaceChildren(box);
    }
}
function field(label, node, value) {
    const wrap = el("label", label);
    node.value = value ?? "";
    wrap.append(node);
    $("#fields").append(wrap);
    return node;
}
function openEditor(title, action, save) {
    form.reset();
    $("#fields").replaceChildren();
    form.querySelector("h2").textContent = title;
    form.querySelector("[role=alert]").textContent = "";
    $("#save").textContent = action;
    submitEdit = save;
    dialog.showModal();
}
function edit(kind, item) {
    if (kind === "tasks" && !projects.length) return edit("projects");
    const type = itemNames[kind];
    let name, detail;
    openEditor((item ? "Edit " : "New ") + type, item ? "Save changes" : "Create " + type, async () => {
        if (!name.value.trim()) throw new Error("Enter a name.");
        const data = { name: name.value.trim() };
        if (kind === "projects") data.description = detail.value.trim() || null;
        else if (item) data.is_completed = item.is_completed;
        else data.project_id = Number(detail.value);
        await request("/" + kind + "/" + (item?.id ?? ""), item ? "PUT" : "POST", data);
    });
    name = field(type === "task" ? "Task" : "Project name", el("input"), item?.name);
    name.required = true;
    name.maxLength = kind === "projects" ? 120 : 200;
    if (kind === "projects") {
        detail = field("Description (optional)", el("textarea"), item?.description);
        detail.maxLength = 400;
    } else {
        const select = el("select");
        projects.forEach(p => select.add(new Option(p.name, p.id)));
        detail = field("Project", select, item?.project_id || projectFilter || projects[0].id);
        detail.disabled = Boolean(item);
    }
    name.focus();
}
function removeItem(kind, item) {
    const children = kind === "projects" ? tasks.filter(t => t.project_id === item.id) : [];
    openEditor("Delete " + itemNames[kind] + "?", "Delete", async () => {
        for (const child of children.filter(t => tasks.some(current => current.id === t.id))) {
            await request("/tasks/" + child.id, "DELETE");
            tasks = tasks.filter(task => task.id !== child.id);
        }
        await request("/" + kind + "/" + item.id, "DELETE");
    });
    $("#fields").append(el("p", item.name + (children.length ? " and its " + children.length + " tasks will be deleted." : " will be deleted.")));
    $("#cancel").focus();
}
async function refresh() {
    $("#create")?.setAttribute("disabled", "");
    status.hidden = false;
    status.textContent = "Loading workspace…";
    surface.inert = true;
    try {
        if (!user) user = await request("/users/me");
        $("#identity").textContent = user.name;
        $("#profile summary").textContent = user.name.trim().slice(0, 2).toUpperCase() || "Me";
        document.querySelector("[data-admin]").hidden = user.role !== "admin";
        if (page === "admin" && user.role !== "admin") {
            status.textContent = "Admin access required.";
            return;
        }
        if (page === "admin") accounts = await request("/users/");
        else [projects, tasks] = await Promise.all([request("/projects/"), request("/tasks/")]);
        if (projectFilter && !projects.some(p => String(p.id) === projectFilter)) projectFilter = "";
        status.hidden = true;
        render();
        if ($("#create")) $("#create").disabled = false;
    } catch (error) {
        status.replaceChildren(el("span", error.message), button("Retry", refresh));
    } finally { surface.inert = false; }
}
form.onsubmit = async event => {
    event.preventDefault();
    if (busy) return;
    busy = true;
    const action = $("#save").textContent;
    $("#save").textContent = action === "Delete" ? "Deleting…" : "Saving…";
    $("#save").setAttribute("aria-busy", "true");
    $("#cancel").disabled = $("#save").disabled = true;
    try {
        await submitEdit();
        dialog.close();
        announce("Changes saved.");
        await refresh();
    } catch (error) { form.querySelector("[role=alert]").textContent = error.message; }
    finally {
        busy = false;
        $("#save").textContent = action;
        $("#save").removeAttribute("aria-busy");
        $("#cancel").disabled = $("#save").disabled = false;
    }
};
dialog.oncancel = event => { if (busy) event.preventDefault(); };
$("#cancel").onclick = () => dialog.close();
const profile = $("#profile");
function dismissProfile(event) {
    if (profile.open && !profile.contains(event.target)) profile.open = false;
}
document.addEventListener("pointerdown", dismissProfile);
document.addEventListener("focusin", dismissProfile);
document.addEventListener("keydown", event => {
    if (event.key === "Escape" && profile.open) {
        profile.open = false;
        profile.querySelector("summary").focus();
    }
});
$("#logout").onclick = () => session.leave();
if ($("#create")) $("#create").onclick = () => edit(page === "projects" ? "projects" : "tasks");
if (page === "dashboard") $("#context").textContent = new Intl.DateTimeFormat(undefined, { weekday:"long", month:"long", day:"numeric" }).format(new Date());
if (["open","done"].includes(params.get("status"))) scope = params.get("status");
if (!session.token) location.replace("login.html");
else {
    await refresh();
    if (params.has("new") && $("#create") && !$("#create").disabled) $("#create").click();
}
