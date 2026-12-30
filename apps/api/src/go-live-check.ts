// Run by start.sh before migrations and seeding: with GO_LIVE=true and a demo setting left, nothing starts.
import 'dotenv/config';
import { assertGoLiveReady } from './common/go-live.js';

assertGoLiveReady();
