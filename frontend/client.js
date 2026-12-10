export const session = {
    get token() { return localStorage.getItem("access_token"); },
    enter(value) { localStorage.setItem("access_token", value); },
    leave() { localStorage.removeItem("access_token"); location.replace("login.html"); }
};

export async function request(path, method = "GET", payload, publicRoute = false) {
    const headers = new Headers();
    if (!publicRoute && session.token) headers.set("Authorization", "Bearer " + session.token);
    let body;
    if (payload instanceof URLSearchParams) body = payload;
    else if (payload !== undefined) {
        headers.set("Content-Type", "application/json");
        body = JSON.stringify(payload);
    }
    let response;
    try { response = await fetch("http://127.0.0.1:8001" + path, { method, body, headers }); }
    catch { throw new Error("Connection failed. Try again."); }
    if (!publicRoute && response.status === 401) session.leave();
    const data = await response.json().catch(() => null);
    if (!response.ok) {
        const detail = data?.detail;
        throw new Error(typeof detail === "string" ? detail : Array.isArray(detail)
            ? detail.map(item => item.msg).join(" ") : "Request failed. Try again.");
    }
    return data;
}
