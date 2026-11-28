// What the plugin loads: it reads the dynamic var as its module runs.
import { PUBLIC_REGION_NAME } from '$app/env/public';

window.__plugin_env = `top: ${PUBLIC_REGION_NAME}`;
