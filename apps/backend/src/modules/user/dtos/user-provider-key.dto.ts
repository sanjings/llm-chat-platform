import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { USER_LLM_PROVIDERS } from 'src/modules/chat/utils/user-provider-key';

export class ProviderKeyStatusDto {
  @ApiProperty({ enum: USER_LLM_PROVIDERS, example: 'dashscope' })
  provider: (typeof USER_LLM_PROVIDERS)[number];

  @ApiProperty({ example: '通义千问' })
  name: string;

  @ApiProperty({ description: '当前用户是否已配置该服务商的 API Key；接口不回显密钥本身' })
  configured: boolean;
}

export class ProviderKeyListDto {
  @ApiProperty({ type: [ProviderKeyStatusDto] })
  providers: ProviderKeyStatusDto[];
}

export class UpdateProviderKeyDto {
  @ApiProperty({ enum: USER_LLM_PROVIDERS, example: 'dashscope' })
  @IsIn([...USER_LLM_PROVIDERS], { message: '不支持的模型服务商' })
  provider: (typeof USER_LLM_PROVIDERS)[number];

  @ApiProperty({ description: '用户自己的 API Key，保存后不会被回显' })
  @IsNotEmpty({ message: 'API Key 不能为空' })
  @IsString()
  @MaxLength(512, { message: 'API Key 过长' })
  apiKey: string;
}
