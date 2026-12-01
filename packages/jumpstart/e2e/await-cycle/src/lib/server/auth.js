import { db } from './index.js';

export const user = () => `user of ${db.name}`;
