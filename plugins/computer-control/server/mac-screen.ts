/** Turns the accessibility tree of an app into lines the model can read and point at. */

export interface TreeNode {
  role: string;
  name?: string;
  value?: string;
  ref_id?: string | null;
  states?: string[];
  available_actions?: string[];
  children?: TreeNode[];
}

export interface Target {
  ref: string;
  name: string;
  role: string;
}

const NAME_LIMIT = 90;
const VALUE_LIMIT = 1_500;
const NOISE = /^(scrollbar|rulermarker|splitter)$/;
const SHOWN_STATES = new Set(["disabled", "selected", "checked", "expanded"]);

export function clean(text: unknown): string {
  return String(text ?? "")
    .replace(/[\u200e\u200f\u202a-\u202e]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export class Listing {
  readonly targets = new Map<string, Target>();

  /** A control is called by what it says. The tool's own refs (e6) get mixed up with a button that says 7. */
  add(ref: string, label: string, role: string): string {
    const name = label.replaceAll('"', "'").slice(0, NAME_LIMIT);
    let id = name;
    for (let copy = 2; this.targets.has(id.toLowerCase()); copy++) id = `${name} #${copy}`;
    this.targets.set(id.toLowerCase(), { ref, name, role });
    return `"${id}"`;
  }

  window(node: TreeNode, parentName = ""): string[] {
    if (NOISE.test(node.role)) return [];
    const line = this.line(node, parentName);
    const name = clean(node.name) || parentName;
    const below = (node.children ?? []).flatMap((child) => this.window(child, name));
    return line ? [line, ...below] : below;
  }

  private line(node: TreeNode, parentName: string): string | null {
    const name = clean(node.name);
    const value = clean(node.value).slice(0, VALUE_LIMIT);
    const actions = node.available_actions ?? [];
    const usable = Boolean(node.ref_id) && actions.some((action) => action !== "RightClick");
    const editable = actions.includes("SetValue");
    const repeated = name === parentName && (!value || value === name) && !editable;
    if ((!name && !value && !editable) || repeated) {
      return usable && node.role === "scrollarea"
        ? `scrollarea ${this.add(node.ref_id!, "scroll area", node.role)}`
        : null;
    }
    const states = (node.states ?? []).filter((state) => SHOWN_STATES.has(state));
    const active = usable && !states.includes("disabled");
    const label = active ? this.add(node.ref_id!, name || node.role, node.role) : name;
    const shownValue = value && value !== name ? ` value: ${value}` : "";
    const shownStates = states.length ? ` (${states.join(", ")})` : "";
    return `${node.role} ${label}${shownValue}${shownStates}`;
  }

  menus(node: TreeNode, trail: string[] = []): string[] {
    return (node.children ?? []).flatMap((item) => {
      const name = clean(item.name);
      // Services are other apps' tools, the same list in every app.
      if (name === "Services") return [];
      if (item.role !== "menuitem") return this.menus(item, trail);
      // The Apple menu belongs to the whole Mac: restart, shut down, log out.
      const isAppleMenu = trail.length === 0 && name === "Apple";
      if (!name || isAppleMenu || item.states?.includes("disabled")) return [];
      const here = [...trail, name];
      if (item.children?.length) return this.menus(item, here);
      const command = here.join(" > ");
      return trail.length > 0 && item.ref_id ? [this.add(item.ref_id, command, item.role)] : [];
    });
  }
}
