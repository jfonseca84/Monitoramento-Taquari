import React from 'react';

// Texto exibido nos pop-ups de Termos de Uso e Privacidade do rodapé (LegalPopup).
// Reflete o que o site faz hoje: consulta dados oficiais (SGB/ANA), formulário de contato, cadastro de alertas
// e a localização opcional usada só no aparelho. Revisão jurídica recomendada antes de tratar como definitivo.

export const LEGAL_UPDATED_AT = '27/09/2026';
const CONTACT_EMAIL = 'suporte@fonsetech.com.br';

const H = (t: string) => <h3 className="text-[15px] font-extrabold mt-6 mb-2 first:mt-0">{t}</h3>;
const P: React.FC<{ children: React.ReactNode }> = ({ children }) => <p className="text-[14px] leading-[1.7] text-[#3A434E] mb-3">{children}</p>;
const UL: React.FC<{ items: React.ReactNode[] }> = ({ items }) => (
  <ul className="list-disc pl-5 mb-3 flex flex-col gap-1.5 text-[14px] leading-[1.6] text-[#3A434E]">
    {items.map((it, i) => (
      <li key={i}>{it}</li>
    ))}
  </ul>
);

export const TermsContent: React.FC = () => (
  <>
    <P>
      Estes Termos de Uso regulam o acesso e a utilização do site <b>Nível Rio Taquari</b> ("site", "plataforma"), mantido por João Fonseca
      (Fonsetech). Ao usar o site, você concorda com estes termos.
    </P>

    {H('1. O que é o site')}
    <P>
      O Nível Taquari reúne e apresenta, de forma organizada, dados de monitoramento hidrológico publicados por fontes oficiais — o Serviço
      Geológico do Brasil (SGB/SACE) e a Agência Nacional de Águas e Saneamento Básico (ANA). O site coleta essas informações periodicamente,
      processa e exibe o nível dos rios, tendências, cotas de referência, previsão do tempo e histórico de cheias.
    </P>

    {H('2. Uma ferramenta complementar, não oficial')}
    <P>
      O Nível Taquari <b>não é um canal oficial</b> de alerta, monitoramento ou resposta a emergências. Ele não substitui as informações e os
      alertas emitidos pela Defesa Civil, pelo SGB, pela ANA, pelas prefeituras ou por qualquer outro órgão público responsável. Em caso de
      risco ou de dúvida sobre a situação de um rio, siga sempre as orientações desses órgãos oficiais.
    </P>

    {H('3. Limites e possíveis falhas')}
    <UL
      items={[
        'Os dados exibidos dependem de fontes externas, que podem atrasar, falhar ou apresentar inconsistências pontuais.',
        'O site pode ficar temporariamente indisponível para manutenção ou por falhas técnicas.',
        'O site está em desenvolvimento contínuo: funcionalidades e informações podem ser ajustadas, corrigidas ou descontinuadas sem aviso prévio.',
        'Mapas de mancha de inundação (quando disponíveis) são indicativos e não substituem levantamentos técnicos oficiais.'
      ]}
    />
    <P>
      O uso das informações do site para decisões de segurança pessoal, patrimonial ou operacional é de responsabilidade exclusiva do usuário.
      Não nos responsabilizamos por danos decorrentes de decisões tomadas com base nos dados aqui exibidos.
    </P>

    {H('4. Cadastro de alertas e formulário de contato')}
    <P>
      Ao se cadastrar para receber alertas ou ao enviar uma mensagem pelo formulário de contato, você concorda com o uso dos dados informados
      para as finalidades descritas na nossa <b>Política de Privacidade</b>.
    </P>

    {H('5. Uso adequado')}
    <UL
      items={[
        'Não é permitido tentar sobrecarregar, invadir ou comprometer o funcionamento do site ou de seus sistemas.',
        'Não é permitido copiar, reproduzir ou redistribuir o conteúdo do site de forma que sugira ser fonte oficial ou substitua a atribuição às fontes originais (SGB/ANA).',
        'Os dados de nível e vazão dos rios são de interesse público e podem ser consultados livremente por pessoas. Já o código-fonte, a arquitetura de coleta e a forma como os dados são obtidos e combinados são de propriedade do mantenedor do site — não é permitido raspar (scraping), reproduzir a arquitetura, treinar modelos de inteligência artificial com o conteúdo do site, ou criar serviços concorrentes a partir dessa engenharia, sem autorização prévia por escrito.',
        'O site pode restringir o acesso de quem descumprir estes termos.'
      ]}
    />

    {H('6. Alterações')}
    <P>Estes Termos podem ser atualizados a qualquer momento, para refletir mudanças no site ou na legislação. A data da última atualização consta no topo desta página.</P>

    {H('7. Contato')}
    <P>
      Dúvidas sobre estes Termos podem ser enviadas para{' '}
      <a href={`mailto:${CONTACT_EMAIL}`} className="text-[#1F6F95] font-semibold hover:underline">
        {CONTACT_EMAIL}
      </a>
      .
    </P>
  </>
);

export const PrivacyContent: React.FC = () => (
  <>
    <P>
      Esta Política de Privacidade explica quais dados o site <b>Nível Rio Taquari</b> trata, para quê, e quais são os seus direitos, em
      conformidade com a Lei Geral de Proteção de Dados (Lei nº 13.709/2018 — LGPD).
    </P>

    {H('1. Quem é o responsável pelo tratamento')}
    <P>
      O Nível Rio Taquari é mantido por <b>João Fonseca</b> (Fonsetech). Para qualquer assunto relacionado a dados pessoais e a esta política,
      o contato é{' '}
      <a href={`mailto:${CONTACT_EMAIL}`} className="text-[#1F6F95] font-semibold hover:underline">
        {CONTACT_EMAIL}
      </a>
      .
    </P>

    {H('2. Quais dados tratamos')}
    <UL
      items={[
        <>
          <b>Formulário de Contato:</b> nome, e-mail, mensagem e, quando o usuário anexa, o arquivo enviado.
        </>,
        <>
          <b>Cadastro de alertas de risco:</b> os dados informados no cadastro (nome, contato e cidade de interesse), usados para o envio de
          comunicações sobre o nível dos rios.
        </>,
        <>
          <b>Localização do aparelho (opcional):</b> quando o usuário autoriza no celular ou tablet, a posição é usada apenas para abrir o site
          na cidade mais próxima. Essa posição é processada no próprio aparelho e <b>não é enviada nem armazenada em nossos servidores</b>.
        </>,
        <>
          <b>Preferências salvas no navegador:</b> o tema (claro/escuro) escolhido, se já respondeu ao aviso de localização e se já aceitou
          estes Termos. Ficam guardadas só no seu aparelho (localStorage), e não em nossos servidores.
        </>,
        <>
          <b>Dados técnicos de navegação:</b> informações padrão de acesso a um site (como endereço IP e tipo de navegador), tratadas pela
          infraestrutura de hospedagem para segurança e funcionamento do serviço.
        </>
      ]}
    />
    <P>Não coletamos dados sensíveis (saúde, origem racial, opinião política, entre outros) e o site não é direcionado a crianças.</P>

    {H('3. Para que usamos esses dados')}
    <UL
      items={[
        'Responder às mensagens enviadas pelo formulário de contato.',
        'Enviar os alertas para quem se cadastrou para recebê-los.',
        'Abrir o site na cidade do usuário, quando ele autoriza o uso da localização.',
        'Manter e melhorar o funcionamento do site, incluindo segurança e prevenção de abusos.'
      ]}
    />

    {H('4. Base legal (LGPD)')}
    <P>
      Tratamos os dados do formulário de contato e do cadastro de alertas com base no <b>consentimento</b> do usuário (art. 7º, I, e art. 11, I,
      da LGPD), dado ao preencher e enviar cada formulário. A localização do aparelho depende de autorização explícita do navegador, que o
      usuário pode conceder ou recusar a qualquer momento.
    </P>

    {H('5. Com quem compartilhamos')}
    <P>
      Os dados podem ser processados por prestadores de serviço de infraestrutura (hospedagem e banco de dados) necessários para o
      funcionamento do site, sob obrigação de confidencialidade. Não vendemos nem compartilhamos dados pessoais com terceiros para fins
      comerciais ou de publicidade.
    </P>

    {H('6. Por quanto tempo guardamos')}
    <P>
      As mensagens de contato e os cadastros de alerta ficam guardados enquanto forem necessários para a finalidade que motivou a coleta, ou
      até que o titular solicite a exclusão. Dados salvos no navegador (tema, preferências) permanecem até você limpar os dados do site no seu
      próprio aparelho.
    </P>

    {H('7. Seus direitos')}
    <P>Conforme a LGPD, você pode solicitar, a qualquer momento, mediante contato pelo e-mail acima:</P>
    <UL
      items={[
        'Confirmação de que tratamos seus dados, e acesso a eles.',
        'Correção de dados incompletos, inexatos ou desatualizados.',
        'Anonimização, bloqueio ou eliminação de dados desnecessários ou tratados em desacordo com a lei.',
        'Portabilidade dos dados a outro fornecedor, quando aplicável.',
        'Revogação do consentimento e exclusão dos dados tratados com base nele (por exemplo, sair da lista de alertas).',
        'Informação sobre com quem compartilhamos seus dados.'
      ]}
    />

    {H('8. Segurança')}
    <P>
      Adotamos medidas técnicas e organizacionais razoáveis para proteger os dados sob nossa responsabilidade contra acessos não autorizados e
      situações acidentais ou ilícitas de destruição, perda, alteração ou vazamento.
    </P>

    {H('9. Alterações desta política')}
    <P>Esta política pode ser atualizada para refletir mudanças no site ou na legislação. A data da última atualização consta no topo desta página.</P>
  </>
);
