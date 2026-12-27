import { library } from '@ogygia/config/tsdown';
import { strip } from 'anumana/build';

export default library({ plugins: [strip({ check: true })] });
