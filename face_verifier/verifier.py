"""Stateless CompreFace verification endpoint for EvacSense."""

import base64
import binascii
import hmac
import io
import math
import os

from flask import Flask, jsonify, request
import numpy as np
from PIL import Image
from src.constants import ENV
from src.services.facescan.plugins import base as plugin_base
from src.services.facescan.plugins.managers import plugin_manager


ENV.RUN_MODE = True
plugin_base.MODELS_ROOT = "/app/ml/.models"
app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 1_601_024


class InvalidPhoto(Exception):
    pass


def read_jpeg(encoded):
    if not isinstance(encoded, str) or len(encoded) > 800_000:
        raise InvalidPhoto
    try:
        with Image.open(io.BytesIO(base64.b64decode(encoded, validate=True))) as image:
            if image.format != "JPEG" or max(image.size) > 4096:
                raise InvalidPhoto
            return np.asarray(image.convert("RGB"))
    except (ValueError, OSError, binascii.Error, Image.DecompressionBombError):
        raise InvalidPhoto from None


def embedding(encoded):
    detector = plugin_manager.detector
    image = read_jpeg(encoded)
    faces = detector.find_faces(image, det_prob_threshold=0.85)
    if len(faces) != 1:
        raise InvalidPhoto
    vector = plugin_manager.calculator.calc_embedding(detector.crop_face(image, faces[0]))
    magnitude = np.linalg.norm(vector)
    if not math.isfinite(magnitude) or magnitude == 0:
        raise InvalidPhoto
    return vector / magnitude


@app.route("/health", methods=["GET"])
def health():
    return jsonify({"status": "ok"})


@app.route("/api/v1/verification/verify", methods=["POST"])
def verify():
    key = os.environ.get("COMPREFACE_API_KEY", "")
    if not key or not hmac.compare_digest(key.encode(), request.headers.get("x-api-key", "").encode()):
        return jsonify({"message": "Authentication required."}), 401

    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return jsonify({"message": "Supply two JPEG images."}), 400
    source_photo, target_photo = payload.get("source_image"), payload.get("target_image")
    try:
        source = embedding(source_photo)
        target = source if source_photo == target_photo else embedding(target_photo)
    except InvalidPhoto:
        return jsonify({"message": "Use a clear JPEG photo of one face in each image."}), 422

    # Use CompreFace's Euclidean distance and the installed model's coefficients.
    midpoint, scale = plugin_manager.calculator.ml_model.similarity_coefficients
    distance = np.linalg.norm(source - target)
    similarity = (math.tanh((midpoint - distance) * scale) + 1) / 2
    return jsonify({"result": [{"face_matches": [{"similarity": similarity}]}]})
