class SourceNotFound(LookupError):
    pass


class InvalidSource(ValueError):
    pass


class SourceUnavailable(RuntimeError):
    pass
