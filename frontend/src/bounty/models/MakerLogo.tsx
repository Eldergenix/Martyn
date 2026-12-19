import type { LocalMaker } from "../../../../source/shared/localModels";
import { makerNames } from "../../../../source/shared/localModels";
import deepmind from "../brand/deepmind.svg";
import meta from "../brand/meta.svg";
import microsoft from "../brand/microsoft.svg";
import mistral from "../brand/mistral.svg";
import nvidia from "../brand/nvidia.svg";
import openai from "../brand/openai.svg";
import qwen from "../brand/qwen.svg";
import zai from "../brand/zai.svg";

const logos: Record<LocalMaker, string> = { meta, alibaba: qwen, google: deepmind, zai, mistral, openai, nvidia, microsoft };

/** The logo of the lab that makes a model. */
export function MakerLogo({ maker, size = 20 }: { maker: LocalMaker; size?: number }) {
  return <img className="makerLogo" data-maker={maker} src={logos[maker]} width={size} height={size}
    alt={makerNames[maker]} title={makerNames[maker]} draggable={false}/>;
}
