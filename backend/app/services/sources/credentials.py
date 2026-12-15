from cryptography.fernet import Fernet, InvalidToken

from app.core.config import settings
from app.services.sources.errors import SourceUnavailable


def password_cipher() -> Fernet:
    if not settings.SOURCE_ENCRYPTION_KEY:
        raise SourceUnavailable("На сервере не настроен ключ шифрования подключений.")
    try:
        return Fernet(settings.SOURCE_ENCRYPTION_KEY.encode())
    except (ValueError, TypeError) as error:
        raise SourceUnavailable(
            "Неверный ключ шифрования подключений на сервере."
        ) from error


def encrypt_password(password: str) -> str:
    return password_cipher().encrypt(password.encode()).decode()


def decrypt_password(encrypted: str) -> str:
    try:
        return password_cipher().decrypt(encrypted.encode()).decode()
    except InvalidToken as error:
        raise SourceUnavailable(
            "Не удалось расшифровать пароль. Проверьте ключ сервера."
        ) from error
