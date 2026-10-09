"""FrequencIA — Remote Script de Ableton Live (ver docs/protocol.md)."""


def create_instance(c_instance):
    # Import diferido: surface importa el framework de Live, que solo existe dentro de Live.
    from .surface import FrequencIA

    return FrequencIA(c_instance)
