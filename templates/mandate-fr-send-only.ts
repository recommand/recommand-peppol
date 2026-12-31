export const FRENCH_SEND_ONLY_MANDATE_TEMPLATE = `<!DOCTYPE html>
<html lang="fr">
  <head>
    <meta charSet="utf-8" />
    <title>{{title}} - {{reference}}</title>
    <style>
      /* Tailwind preflight is injected by the Tailwind PDF generator */
      @page { size: A4; margin: 14mm; }
 body {
 margin: 0;
 padding: 0;
 background: #fff;
      }
      .mandate-block,
      .mandate-row {
 break-inside: avoid;
 page-break-inside: avoid;
      }
    </style>
  </head>
  <body class="text-black text-[11.5px] leading-relaxed">
    <div class="max-w-3xl mx-auto">
      <header class="pb-4 mandate-block">
        <p class="text-[10px] font-semibold tracking-wide uppercase">
 Mandat
        </p>
        <h1 class="mt-1 text-xl font-semibold tracking-tight">{{title}}</h1>
        <p class="mt-1 text-[11px]">{{subtitle}}</p>
        <p class="mt-3 text-[10px] space-x-2">
          <span>Référence : {{reference}}</span>
          <span>&bull;</span>
          <span>Établi le {{issueDate}}</span>
        </p>
      </header>

 {{#assujetti}}
        <section class="flex gap-4 border-t border-black py-4 mandate-block">
          <div class="w-6 shrink-0 text-sm font-semibold">1.</div>
          <div class="flex-1">
            <p>
 Assujetti donnant mandat à une Plateforme Agréée (désignée en 2) pour émettre ses
 factures électroniques :
            </p>
            <dl class="mt-3 grid grid-cols-[10rem_1fr] gap-x-4 gap-y-1.5">
              <dt>Dénomination sociale</dt>
              <dd class="font-medium">{{legalName}}</dd>
              <dt>N° de SIREN</dt>
              <dd class="font-mono">{{siren}}</dd>
              <dt>Adresse postale</dt>
              <dd>
 {{street}}<br />
 {{postalCode}} {{city}}<br />
 {{countryName}}
              </dd>
            </dl>
          </div>
        </section>
 {{/assujetti}}

      <section class="flex gap-4 border-t border-black py-4 mandate-block">
        <div class="w-6 shrink-0 text-sm font-semibold">2.</div>
        <div class="flex-1">
          <p>
 Plateforme Agréée (PA) mandatée par l'Assujetti (désigné en 1) pour émettre ses
 factures électroniques :
          </p>
 {{#platform}}
            <dl class="mt-3 grid grid-cols-[10rem_1fr] gap-x-4 gap-y-1.5">
              <dt>Dénomination sociale</dt>
              <dd class="font-medium">{{legalName}}</dd>
              <dt>N° de SIREN *</dt>
              <dd class="font-mono">{{#siren}}{{siren}}{{/siren}}{{^siren}}<span class="font-sans">Néant</span>{{/siren}}</dd>
              <dt>N° de matricule *</dt>
              <dd class="font-mono">{{matricule}}</dd>
            </dl>
 {{/platform}}
          <p class="mt-2 text-[10px]">* {{platformNumberFootnote}}</p>
        </div>
      </section>

      <section class="flex gap-4 border-t border-black py-4 mandate-block">
        <div class="w-6 shrink-0 text-sm font-semibold">3.</div>
        <div class="flex-1">
          <p>
 Date à partir de laquelle l'Assujetti (désigné en 1) souhaite que l'exécution de
 ce mandat soit effective :
          </p>
          <p class="mt-2 font-mono font-medium">{{effectiveDate}}</p>
        </div>
      </section>

      <section class="flex gap-4 border-t border-black py-4 mandate-block">
        <div class="w-6 shrink-0 text-sm font-semibold">4.</div>
        <div class="flex-1">
          <p>Objet du mandat confié à la PA désignée en 2 :</p>
          <ul class="mt-3 space-y-2">
 {{#scopeItems}}
              <li class="flex gap-2 mandate-row">
                <span>&bull;</span>
                <span>
                  <span class="font-medium">{{title}}</span>
                  <span class="block">{{description}}</span>
                </span>
              </li>
 {{/scopeItems}}
          </ul>
          <p class="mt-3">Adresse électronique sous laquelle l'Assujetti émet ses factures :</p>
 {{#senderAddresses}}
            <span class="block font-mono text-[11px] break-all">{{value}}</span>
 {{/senderAddresses}}
        </div>
      </section>

      <section class="flex gap-4 border-t border-black py-4 mandate-block">
        <div class="w-6 shrink-0 text-sm font-semibold">5.</div>
        <div class="flex-1">
          <p>Limites du mandat :</p>
          <ul class="mt-3 space-y-2">
 {{#exclusions}}
              <li class="flex gap-2 mandate-row">
                <span>&bull;</span>
                <span>{{text}}</span>
              </li>
 {{/exclusions}}
          </ul>
        </div>
      </section>

 {{#signatory}}
        <section class="flex gap-4 border-t border-black py-4 mandate-block">
          <div class="w-6 shrink-0 text-sm font-semibold">6.</div>
          <div class="flex-1">
            <p>
 Signature du représentant légal de l'Assujetti désigné au 1 ou d'un représentant
 disposant d'une délégation :
            </p>
            <dl class="mt-3 grid grid-cols-[10rem_1fr] gap-x-4 gap-y-1.5">
              <dt>Prénom</dt>
              <dd class="font-medium">{{firstName}}</dd>
              <dt>Nom</dt>
              <dd class="font-medium">{{lastName}}</dd>
              <dt>Fonction</dt>
              <dd>{{role}}</dd>
              <dt>Date</dt>
              <dd class="font-mono">{{signedAt}}</dd>
            </dl>
 {{#proofReference}}
              <div class="mt-4 rounded-md border border-black px-4 py-3 mandate-block">
                <p class="text-[10px] font-semibold tracking-wide uppercase">
 Signature
                </p>
                <p class="mt-1">
 Signé électroniquement après vérification de l'identité du signataire par
 {{proofMethod}}.
                </p>
                <p class="mt-1 text-[10px]">
 Référence de preuve : <span class="font-mono break-all">{{proofReference}}</span>
                </p>
              </div>
 {{/proofReference}}
 {{^proofReference}}
              <div class="mt-4 rounded-md border border-dashed border-black px-4 py-3 mandate-block">
                <p class="text-[10px] font-semibold tracking-wide uppercase">
 Signature
                </p>
                <p class="mt-1">
 Projet non signé. La signature est apposée par la vérification d'identité
 du signataire.
                </p>
              </div>
 {{/proofReference}}
          </div>
        </section>
 {{/signatory}}

      <p class="mt-2 border-t border-black pt-3 text-[11px] mandate-block">
 L'Assujetti peut révoquer le présent mandat à tout moment par notification écrite à
 la Plateforme Agréée ou à l'opérateur.
      </p>

      <footer class="mt-6 border-t border-black pt-3 text-[10px] mandate-block">
 {{operatorNote}}
      </footer>
    </div>
  </body>
</html>`;
