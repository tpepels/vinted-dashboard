"""Optional pretrained local ResNet-18 image embeddings via ONNX Runtime.

A trusted administrator provisions the ONNX feature extractor once. No model
downloads are performed by the application; inference stays on this host.
The model digest and preprocessing version are part of every vector identity.
"""
from __future__ import annotations

import hashlib
import math
import os
from functools import lru_cache
from pathlib import Path
from PIL import Image

DEFAULT_MODEL = "/app/data/models/resnet18-embedding.onnx"
MAX_MODEL_BYTES = 128 * 1024 * 1024


@lru_cache(maxsize=2)
def _load(path, mtime_ns, size, device):
    import onnxruntime as ort

    if not 0 < size <= MAX_MODEL_BYTES:
        raise ValueError("Invalid local model size")
    model = Path(path).read_bytes()
    version = "resnet18-imagenet-v1:" + hashlib.sha256(model).hexdigest()
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    options.inter_op_num_threads = 1
    providers = ["CPUExecutionProvider"]
    if device != "cpu" and "CUDAExecutionProvider" in ort.get_available_providers():
        providers.insert(0,"CUDAExecutionProvider")
    try:
        session=ort.InferenceSession(model,sess_options=options,providers=providers)
    except Exception:
        if len(providers)==1:
            raise
        session=ort.InferenceSession(model,sess_options=options,providers=["CPUExecutionProvider"])
    inputs=session.get_inputs()
    outputs=session.get_outputs()
    if len(inputs)!=1 or len(outputs)!=1 or inputs[0].type!="tensor(float)":
        raise ValueError("Expected one float image input and one embedding output")
    if len(inputs[0].shape)!=4 or inputs[0].shape[1:]!=[3,224,224]:
        raise ValueError("Expected a 3×224×224 input")
    return session,inputs[0].name,outputs[0].name,version


def model_path():
    return Path(os.getenv("PHOTO_EMBEDDING_MODEL",DEFAULT_MODEL))


def preprocess(image):
    import numpy as np
    # Equivalent central crop geometry to resize-short-edge 256 then crop 224,
    # without expanding very narrow or tall originals into huge arrays.
    image=image.convert("RGB")
    side=max(1,min(image.size)*224/256)
    x=(image.width-side)/2
    y=(image.height-side)/2
    image=image.resize((224,224),Image.Resampling.BILINEAR,box=(x,y,x+side,y+side))
    pixels=np.asarray(image,dtype=np.float32)/np.float32(255)
    pixels=(pixels-np.array([.485,.456,.406],dtype=np.float32))/np.array([.229,.224,.225],dtype=np.float32)
    return np.ascontiguousarray(pixels.transpose(2,0,1)[None,:,:,:])


def embedding(image):
    path=model_path()
    if not path.is_file():
        return {"status":"not_configured"}
    try:
        stat=path.stat()
        session,input_name,output_name,version=_load(str(path),stat.st_mtime_ns,stat.st_size,
                                                     os.getenv("PHOTO_EMBEDDING_DEVICE","auto"))
        tensor=preprocess(image)
        try:
            result=session.run([output_name],{input_name:tensor})[0]
        except Exception:
            if session.get_providers()[0]=="CPUExecutionProvider":
                raise
            session,input_name,output_name,version=_load(str(path),stat.st_mtime_ns,stat.st_size,"cpu")
            result=session.run([output_name],{input_name:tensor})[0]
        if result.shape!=(1,512):
            raise ValueError("Expected 512 ResNet-18 features")
        values=result[0].tolist()
        if not all(math.isfinite(v) for v in values):
            raise ValueError("Non-finite model output")
        norm=math.sqrt(sum(v*v for v in values))
        if not norm:
            raise ValueError("Empty embedding")
        return {"status":"complete","version":version,"vector":[round(v/norm,7) for v in values],
                "provider":session.get_providers()[0]}
    except Exception:
        # Keep image storage and CPU appearance search available if model
        # provisioning, runtime or provider initialization is unavailable.
        return {"status":"unavailable"}


def model_info():
    path=model_path()
    if not path.is_file():
        return {"status":"not_configured"}
    try:
        stat=path.stat()
        session,_,_,version=_load(str(path),stat.st_mtime_ns,stat.st_size,
                                   os.getenv("PHOTO_EMBEDDING_DEVICE","auto"))
        return {"status":"complete","version":version,"provider":session.get_providers()[0]}
    except Exception:
        return {"status":"unavailable"}
