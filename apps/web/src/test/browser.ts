import { GlobalRegistrator } from "@happy-dom/global-registrator";
import * as React from "react";

GlobalRegistrator.register({ url: "http://localhost" });

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, React });
