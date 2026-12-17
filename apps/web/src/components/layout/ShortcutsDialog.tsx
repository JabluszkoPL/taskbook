import { Fragment } from "react";
import { keyCaps, SHORTCUT_GROUPS, SHORTCUTS } from "../../lib/shortcuts";
import { Modal } from "../ui/Modal";

/** The `?` cheat sheet: every shortcut in lib/shortcuts.ts, by group. */
export function ShortcutsDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Keyboard shortcuts"
      className="shortcuts-modal"
      subtitle="Task list keys act on the focused row. Most keys stand aside while you type."
    >
      <div className="shortcuts-groups">
        {SHORTCUT_GROUPS.map((group) => (
          <section key={group} className="shortcuts-group">
            <h3 className="shortcuts-group-title">{group}</h3>
            <dl className="shortcuts-list">
              {SHORTCUTS.filter((s) => s.group === group).map((s) => (
                <div key={s.id} className="shortcuts-item">
                  <dt className="shortcuts-keys">
                    {s.keys.map((alt, i) => (
                      <Fragment key={alt}>
                        {i > 0 && <span className="shortcuts-or">or</span>}
                        {keyCaps(alt).map((chord, j) => (
                          <Fragment key={j}>
                            {j > 0 && (
                              <span className="shortcuts-then">then</span>
                            )}
                            {chord.map((cap) => (
                              <kbd key={cap}>{cap}</kbd>
                            ))}
                          </Fragment>
                        ))}
                      </Fragment>
                    ))}
                  </dt>
                  <dd className="shortcuts-label">{s.label}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Modal>
  );
}
