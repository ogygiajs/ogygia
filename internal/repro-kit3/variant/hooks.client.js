// hooks.client.js of the second build: the runtime runs it on a csr=false page, and it reads the
// dynamic var as its module runs.
import { PUBLIC_REGION_NAME } from '$app/env/public';

window.__client_hooks_env = `top: ${PUBLIC_REGION_NAME}`;

export const init = () => {};
