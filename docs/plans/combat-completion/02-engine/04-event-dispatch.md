# 事件

dispatchEquipmentEvent 输入battleId、teamId、ownerUid、sourceUid、abilityId、actionId、hitId、round、phase、chain。按释放去重actionId，受击增加targetId，伤害增加hitId。六目标三段计1释放6受击18伤害。

先查存活、来源、条件，再消费次数入队。仅WAITING累计。退出清临时增益，永久首次保留。
