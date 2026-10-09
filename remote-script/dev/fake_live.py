"""Live falso para desarrollo: el Remote Script real (Runtime) sobre los fakes del LOM.

Sirve para probar `pnpm bridge:*` (y más adelante el agente) sin abrir Ableton, y para
el test de interoperabilidad TS ↔ Python.

Uso (desde la raíz): pnpm fake-live [--port 9877] [--token T]
"""

import argparse
import logging
import time

from FrequencIA.config import DEFAULT_PORT, Config
from FrequencIA.runtime import Runtime
from FrequencIA.validation import load_command_schemas
from tests.fakes import FakeApplication, FakeBrowser, FakeSong, FakeTrack, fake_live_module
from tests.paths import COMMAND_SCHEMAS_DIR

# Cadencia aproximada de update_display en Live.
TICK_SECONDS = 0.1


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    parser.add_argument("--token", default=None)
    args = parser.parse_args()

    logging.basicConfig(level=logging.DEBUG, format="%(asctime)s %(levelname)s %(message)s")
    song = FakeSong(tracks=[FakeTrack("Drums", kind="midi"), FakeTrack("Vox", kind="audio")])
    runtime = Runtime(
        Config(args.port, args.token),
        load_command_schemas(COMMAND_SCHEMAS_DIR),
        lambda: song,
        FakeApplication(browser=FakeBrowser(song)),
        fake_live_module(),
        logging.getLogger("fake-live"),
    )
    runtime.start()
    print(f"fake Live listening on 127.0.0.1:{runtime.port}", flush=True)
    try:
        while True:
            runtime.tick()
            song.tick(TICK_SECONDS)
            time.sleep(TICK_SECONDS)
    except KeyboardInterrupt:
        pass
    finally:
        runtime.stop()


if __name__ == "__main__":
    main()
