/** The image docs' demo photo, made by scripts/demo-art.ts. */
export const harbor = import.meta.og.image('./images/harbor-light.jpg');

/** The same photo with its dark twin. */
export const harbor_twinned = import.meta.og.image('./images/harbor-light.jpg', {
	dark: './images/harbor-dark.jpg'
});
