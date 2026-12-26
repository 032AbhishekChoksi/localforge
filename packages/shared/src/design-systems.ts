import { z } from "zod";

export const designSystemDefinitionSchema = z.object({
  colors: z.object({
    primary: z.string().trim().min(1).max(32),
    background: z.string().trim().min(1).max(32),
    surface: z.string().trim().min(1).max(32),
    text: z.string().trim().min(1).max(32),
    muted: z.string().trim().min(1).max(32),
    accent: z.string().trim().min(1).max(32),
    border: z.string().trim().min(1).max(32),
  }),
  typography: z.object({
    fontSans: z.string().trim().min(1).max(160),
    fontMono: z.string().trim().min(1).max(160),
    headingScale: z.enum(["compact", "balanced", "expressive"]).default("balanced"),
  }),
  spacing: z.object({
    unitPx: z.number().int().min(2).max(12).default(4),
    containerMaxWidth: z.string().trim().min(1).max(32).default("1200px"),
  }),
  radius: z.object({
    sm: z.string().trim().min(1).max(24).default("6px"),
    md: z.string().trim().min(1).max(24).default("10px"),
    lg: z.string().trim().min(1).max(24).default("14px"),
  }),
  styleRules: z.string().trim().max(4000).default(""),
});
export type DesignSystemDefinition = z.infer<typeof designSystemDefinitionSchema>;

export interface BuiltinDesignSystem {
  id: string;
  name: string;
  description: string;
  builtin: true;
  definition: DesignSystemDefinition;
}

export const BUILTIN_DESIGN_SYSTEMS: BuiltinDesignSystem[] = [
  {
    id: "ds-slate-precision",
    name: "Slate Precision",
    description: "High-contrast dark interface tokens with crisp borders and sky-blue accents.",
    builtin: true,
    definition: {
      colors: {
        primary: "#38bdf8",
        background: "#0b0e11",
        surface: "#12171d",
        text: "#eef2f6",
        muted: "#93a0ad",
        accent: "#22d3ee",
        border: "#222a33",
      },
      typography: {
        fontSans: "ui-sans-serif, system-ui, -apple-system, sans-serif",
        fontMono: "ui-monospace, SFMono-Regular, Menlo, monospace",
        headingScale: "balanced",
      },
      spacing: { unitPx: 4, containerMaxWidth: "1200px" },
      radius: { sm: "6px", md: "10px", lg: "14px" },
      styleRules: "Use clean hairline borders, strong foreground contrast, compact card spacing, and clear keyboard focus rings.",
    },
  },
  {
    id: "ds-warm-editorial",
    name: "Warm Editorial",
    description: "Bright, approachable light palette with generous whitespace and refined rounded cards.",
    builtin: true,
    definition: {
      colors: {
        primary: "#0f766e",
        background: "#fafaf8",
        surface: "#ffffff",
        text: "#1c1917",
        muted: "#57534e",
        accent: "#d97706",
        border: "#e7e5e4",
      },
      typography: {
        fontSans: "Georgia, ui-serif, serif",
        fontMono: "ui-monospace, SFMono-Regular, Menlo, monospace",
        headingScale: "expressive",
      },
      spacing: { unitPx: 4, containerMaxWidth: "1120px" },
      radius: { sm: "8px", md: "12px", lg: "18px" },
      styleRules: "Favor airy padding, restrained shadows, readable line lengths (60-72ch), and accessible AA+ contrast on buttons and form inputs.",
    },
  },
];

export function renderDesignSystemMarkdown(name: string, def: DesignSystemDefinition): string {
  return [
    `# Design System: ${name}`,
    "",
    "## Colors",
    `- Primary: \`${def.colors.primary}\``,
    `- Background: \`${def.colors.background}\``,
    `- Surface: \`${def.colors.surface}\``,
    `- Text: \`${def.colors.text}\``,
    `- Muted: \`${def.colors.muted}\``,
    `- Accent: \`${def.colors.accent}\``,
    `- Border: \`${def.colors.border}\``,
    "",
    "## Typography",
    `- Sans: \`${def.typography.fontSans}\``,
    `- Mono: \`${def.typography.fontMono}\``,
    `- Heading scale: \`${def.typography.headingScale}\``,
    "",
    "## Spacing & Radius",
    `- Base unit: \`${def.spacing.unitPx}px\``,
    `- Container max width: \`${def.spacing.containerMaxWidth}\``,
    `- Radius: sm=\`${def.radius.sm}\`, md=\`${def.radius.md}\`, lg=\`${def.radius.lg}\``,
    "",
    "## Style Rules",
    def.styleRules || "Maintain responsive, accessible, consistent styling across all views.",
    "",
  ].join("\n");
}
