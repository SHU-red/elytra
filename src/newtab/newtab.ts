import { resolveInput } from "../content/commands";

const form = document.getElementById("start-form") as HTMLFormElement | null;
const input = document.getElementById("start-input") as HTMLInputElement | null;

form?.addEventListener("submit", event => {
    event.preventDefault();
    if (!input) return;
    const target = resolveInput(input.value, location.href);
    if (target) location.assign(target.url);
});
