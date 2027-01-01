// Installs ./web.ts, as the iPhone's background bundle begins
// (scripts/build-mobile.mjs buildBackground): apart from it, so that a test
// can load the one without the other.

import { installWeb } from './web.ts';

installWeb();
