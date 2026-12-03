#!/usr/bin/env python3
"""Explicit one-time provisioning of a pretrained local ResNet-18 extractor.

Requires a provisioning environment with torch, torchvision, onnx and
onnxruntime. Torchvision obtains its official ImageNet weights only when
this command is deliberately run. The deployed dashboard never downloads them.
"""
import argparse
import hashlib
import os
from pathlib import Path
import tempfile


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output",type=Path,required=True)
    args=parser.parse_args()
    import numpy as np
    import onnx
    import onnxruntime as ort
    import torch
    from torchvision.models import resnet18, ResNet18_Weights

    model=resnet18(weights=ResNet18_Weights.IMAGENET1K_V1).eval()
    model.fc=torch.nn.Identity()
    sample=torch.zeros((1,3,224,224),dtype=torch.float32)
    destination=args.output.resolve()
    destination.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(dir=destination.parent) as tmp:
        path=Path(tmp)/"features.onnx"
        torch.onnx.export(model,sample,str(path),input_names=["image"],output_names=["embedding"],
                          opset_version=17,dynamo=False,external_data=False)
        onnx.checker.check_model(str(path))
        session=ort.InferenceSession(str(path),providers=["CPUExecutionProvider"])
        with torch.no_grad():
            expected=model(sample).cpu().numpy()
        actual=session.run(["embedding"],{"image":sample.numpy()})[0]
        if actual.shape!=(1,512) or not np.allclose(expected,actual,atol=1e-4,rtol=1e-4):
            raise RuntimeError("Exported model failed numerical verification")
        digest=hashlib.sha256(path.read_bytes()).hexdigest()
        os.replace(path,destination)
    print(f"Installed {destination}\nSHA-256: {digest}")


if __name__=="__main__":
    main()
