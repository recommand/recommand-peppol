/**
 * The page every built-in layout is printed on: white, with margins and a number on each sheet.
 * `@page` only counts in print, so the same margins are given to the page on a screen.
 */
export const documentPage = ({ title, body }: { title: string; body: string }) => `<!DOCTYPE html>
<html lang="{{language}}">
  <head>
    <meta charSet="utf-8" />
    <title>${title}</title>
    <style>
      /* Tailwind preflight is injected by the Tailwind PDF generator */
      @page {
        margin: 16mm 16mm 18mm;
        @bottom-right {
          content: counter(page) " / " counter(pages);
          font: 8pt Arial, "Liberation Sans", sans-serif;
          color: #525252;
        }
      }
      @media screen {
        html { box-sizing: border-box; max-width: 210mm; margin: 0 auto; padding: min(16mm, 6vw); background: #fff; }
      }
      body { margin: 0; font-family: Arial, "Liberation Sans", sans-serif; }
    </style>
  </head>
  <body class="text-[12.5px] leading-normal text-neutral-900 tabular-nums">${body}
  </body>
</html>`;

/** Columns that keep their place when one is empty, and fold on a narrow screen. */
export const COLUMNS = "grid grid-cols-[repeat(auto-fill,minmax(11.5rem,1fr))] gap-x-8";

/** The heading of a part of the page. */
export const heading = (text: string) => `<h2 class="mb-1.5 font-bold">${text}</h2>`;

/** A name with its value below it. */
export const fact = (label: string, value: string) => `
        <div>
          <p class="text-[11px] text-neutral-600">${label}</p>
          <p class="break-words">${value}</p>
        </div>`;

/** The title of the document, with its number below it and `aside` across from it. */
export const documentHeader = ({ number, aside }: { number: string; aside: string }) => `
    <header class="flex flex-wrap items-start justify-between gap-x-8 gap-y-4 pb-6 border-b-2 border-neutral-900">
      <div class="flex-1 min-w-[min(100%,16rem)]">
        <h1 class="text-[30px] font-bold leading-[1.1] tracking-tight">{{documentTypeLabel}}</h1>
        <p class="mt-2 text-[15px] leading-tight text-neutral-600 break-words">${number}</p>
      </div>${aside}
    </header>`;

export const STATUS_COLORS = {
  positive: "border-green-700",
  negative: "border-red-700",
  warning: "border-amber-600",
  neutral: "border-blue-700",
};

/** A dot in the colour of the field that is true. It is drawn as a border, which also prints when backgrounds are left out. */
const dot = (colors: Record<string, string>) =>
  `<span class="inline-block shrink-0 h-0 w-0 -translate-y-px rounded-full border-[5px] ${Object.entries(colors)
    .map(([field, color]) => `{{#${field}}}${color}{{/${field}}}`)
    .join("")}"></span>`;

/** A status with its code. */
export const status = ({ colors, label, code }: { colors: Record<string, string>; label: string; code: string }) => `
      <p class="flex items-baseline gap-2.5 text-[17px] font-bold leading-snug">
        ${dot(colors)}
        <span>${label} <span class="font-normal text-neutral-600">${code}</span></span>
      </p>`;

/** A part of the page below the header. */
export const section = (body: string) => `
    <section class="py-5 border-b border-neutral-300 last:border-0 break-inside-avoid">${body}
    </section>`;

type Column = { label: string; value: string; numeric?: boolean };

/** One row for each item in `list`. */
export const table = (list: string, columns: Column[]) => `
      <table class="w-full text-[12.5px] leading-normal text-neutral-900">
        <thead>
          <tr class="border-b border-neutral-900 text-left align-bottom text-[11px] text-neutral-600">${columns
            .map(({ label, numeric }) => `
            <th class="py-2 pr-4 last:pr-0 font-normal${numeric ? " text-right" : ""}">${label}</th>`)
            .join("")}
          </tr>
        </thead>
        <tbody>
          {{#${list}}}
            <tr class="border-b border-neutral-300 last:border-0 align-top break-inside-avoid">${columns
              .map(({ value, numeric }) => `
              <td class="py-2.5 pr-4 last:pr-0${numeric ? " text-right whitespace-nowrap" : " [overflow-wrap:anywhere]"}">${value}</td>`)
              .join("")}
            </tr>
          {{/${list}}}
        </tbody>
      </table>`;

/** The header of a report: what it reports and for which day, and what is done with it. */
export const reportHeader = () =>
  documentHeader({
    number: "{{reference}}",
    aside: `
      <div class="sm:text-right">
        <p class="font-bold">
          ${dot({
            isSubmission: STATUS_COLORS.neutral,
            isCorrection: STATUS_COLORS.warning,
            isCancellation: STATUS_COLORS.negative,
          })}
          {{actionLabel}}
        </p>
        <p>{{reportTypeLabel}}</p>
        <p><span class="text-neutral-600">{{dateLabel}}</span> {{date}}</p>
      </div>`,
  });

/** The header of a message about another document. */
export const messageHeader = ({ date = "{{issueDate}}", details = "" } = {}) =>
  documentHeader({
    number: "{{responseId}}",
    aside: `
      <div class="sm:text-right">
        <p><span class="text-neutral-600">{{labels.issueDate}}</span> ${date}</p>${details}
      </div>`,
  });

export const footnote = (text: string) => `
    <p class="pt-5 text-[11px] text-neutral-600">${text}</p>`;
