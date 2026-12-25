FROM python:3.13-slim@sha256:70729b46c69b4f1e97c4822c1af3df53a1476cf5ddc6c087c0c10bc3a5678c2f

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

RUN useradd --create-home --uid 10001 --shell /usr/sbin/nologin sol
WORKDIR /app

COPY requirements.lock ./
RUN python -m pip install --no-cache-dir --root-user-action=ignore -r requirements.lock

COPY --chown=sol:sol alembic.ini ./
COPY --chown=sol:sol app ./app
COPY --chown=sol:sol migrations ./migrations
COPY --chown=sol:sol config ./config

EXPOSE 8000
USER sol
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers", "--no-server-header", "--no-access-log"]
