# Production defaults to the Docker Hub official image. CI may select the
# official Docker mirror in public ECR when Docker Hub is rate-limiting.
ARG PYTHON_BASE_IMAGE=python:3.13-slim
FROM ${PYTHON_BASE_IMAGE}

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app

# Local OCR; no external inference or model downloads at runtime.
RUN apt-get update && apt-get install -y --no-install-recommends tesseract-ocr tesseract-ocr-eng tesseract-ocr-por tesseract-ocr-nld tesseract-ocr-fra && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY app ./app
COPY migrations ./migrations
COPY alembic.ini .
COPY docker-entrypoint.sh .
RUN python -m compileall -q app migrations \
    && python -m app.ops --help >/dev/null
RUN chmod +x docker-entrypoint.sh && mkdir -p /app/data && chmod 700 /app/data

EXPOSE 8000

ENTRYPOINT ["./docker-entrypoint.sh"]
CMD ["uvicorn", "app.entry:app", "--host", "0.0.0.0", "--port", "8000"]
