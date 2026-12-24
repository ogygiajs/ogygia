/**
 * Turns on what a rules build turns on (`RULES` in src/run.ts): observers are told every move.
 * anumana loads the code as a production build, where `RULES` is off, so a model that checks
 * observers imports this before the code.
 */
(globalThis as { __OGYGIA_RULES__?: boolean }).__OGYGIA_RULES__ = true;
