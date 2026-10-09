"""FrequencIA — Remote Script de Ableton Live (ver docs/protocol.md)."""

import os
import sys

_PACKAGE_DIR = os.path.dirname(os.path.abspath(__file__))


def _sources_mtime():
    latest = 0.0
    for root, _, files in os.walk(_PACKAGE_DIR):
        for name in files:
            if name.endswith(".py"):
                latest = max(latest, os.path.getmtime(os.path.join(root, name)))
    return latest


_LOADED_AT = _sources_mtime()


def forget_loaded_modules():
    """Descarta los módulos del paquete para que el próximo import tome el código instalado.

    También borra los atributos del paquete que apuntan a ellos: `from . import protocol`
    devuelve el atributo si existe, y mezclaría clases viejas con nuevas (pasó en Live: un
    ProtocolError nuevo no lo atrapaba el dispatcher viejo y salía como INTERNAL).
    """
    package = sys.modules[__name__]
    prefix = __name__ + "."
    for name in [name for name in sys.modules if name.startswith(prefix)]:
        del sys.modules[name]
        child = name[len(prefix) :]
        if "." not in child and hasattr(package, child):
            delattr(package, child)


def create_instance(c_instance):
    # Al recargar la Control Surface (None y de nuevo FrequencIA) Live vuelve a llamar acá sin
    # reimportar. Si se instaló una versión nueva, se descarta la vieja.
    global _LOADED_AT
    installed = _sources_mtime()
    if installed > _LOADED_AT:
        forget_loaded_modules()
        _LOADED_AT = installed

    # Import diferido: surface importa el framework de Live, que solo existe dentro de Live.
    from .surface import FrequencIA

    return FrequencIA(c_instance)
