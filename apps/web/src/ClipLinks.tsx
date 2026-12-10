import { ExternalLink } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { t } from "./i18n";
import { clipLinks } from "./model";
import { Popover } from "./Popover";

export function ClipLinks({ text }: { text: string }) {
  const links = useMemo(() => clipLinks(text), [text]);
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const id = useId();
  if (!links.length) return null;
  const label = links.length === 1 ? t("Abrir enlace") : t("Elegir enlace");
  if (links.length === 1)
    return (
      <a
        className="clip-link"
        href={links[0]}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={label}
        title={links[0]}
      >
        <ExternalLink aria-hidden="true" />
      </a>
    );
  return (
    <>
      <button
        className="clip-link"
        type="button"
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={!!anchor}
        aria-controls={anchor ? id : undefined}
        onClick={(event) => setAnchor(anchor ? null : event.currentTarget)}
      >
        <ExternalLink aria-hidden="true" />
      </button>
      {anchor && (
        <Popover
          anchor={anchor}
          close={() => setAnchor(null)}
          title={label}
          className="clip-links"
          toggleId={id}
        >
          <h2>{label}</h2>
          <ul>
            {links.map((href) => (
              <li key={href}>
                <a
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  onMouseDown={(event) => {
                    // Safari can focus the surrounding dialog before dispatching the link click.
                    if (event.button === 0) {
                      event.preventDefault();
                      event.currentTarget.focus({ preventScroll: true });
                    }
                  }}
                  onClick={() => {
                    // Keep the link attached until WebKit performs its native navigation.
                    window.setTimeout(() => {
                      setAnchor(null);
                      if (anchor.isConnected) anchor.focus({ preventScroll: true });
                    }, 0);
                  }}
                >
                  <bdi dir="ltr">{href}</bdi>
                  <ExternalLink aria-hidden="true" />
                </a>
              </li>
            ))}
          </ul>
        </Popover>
      )}
    </>
  );
}
